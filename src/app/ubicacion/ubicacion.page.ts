import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  ViewChild
} from '@angular/core';

import { CommonModule } from '@angular/common';

import {
  AlertController,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  IonButtons,
  IonBackButton,
  IonButton,
  IonSpinner
} from '@ionic/angular';

import { Capacitor } from '@capacitor/core';

import {
  Geolocation,
  Position
} from '@capacitor/geolocation';

import * as L from 'leaflet';

import {
  AcelerometroComponent
} from '../acelerometro/acelerometro.component';

@Component({
  selector: 'app-ubicacion',
  templateUrl: './ubicacion.page.html',
  styleUrls: ['./ubicacion.page.scss'],
  standalone: true,
  imports: [
    CommonModule,
    IonContent,
    IonHeader,
    IonTitle,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonButton,
    IonSpinner,
    AcelerometroComponent
  ]
})
export class UbicacionPage implements OnDestroy {

  @ViewChild('contenedorMapa')
  contenedorMapa?: ElementRef<HTMLDivElement>;

  @ViewChild(AcelerometroComponent)
  acelerometro?: AcelerometroComponent;

  // --------------------------------
  // UBICACIÓN GPS
  // --------------------------------

  latitud: number | null = null;
  longitud: number | null = null;
  precision: number | null = null;

  obteniendo = false;
  mapaVisible = false;

  // --------------------------------
  // RASTREO CONTINUO
  // --------------------------------

  rastreando = false;
  iniciandoRastreo = false;
  actualizaciones = 0;
  ultimaActualizacion: Date | null = null;

  mensaje = 'Presiona el botón para obtener tu ubicación actual.';
  error = '';

  // --------------------------------
  // GEOFENCING
  // --------------------------------

  centroGeocerca: { lat: number; lng: number } | null = null;

  radioGeocerca = 100;

  distanciaGeocerca: number | null = null;
  dentroGeocerca: boolean | null = null;

  // --------------------------------
  // MAPA LEAFLET
  // --------------------------------

  private mapa: L.Map | null = null;
  private marcador: L.CircleMarker | null = null;
  private circuloPrecision: L.Circle | null = null;

  private marcadorGeocerca: L.CircleMarker | null = null;
  private circuloGeocerca: L.Circle | null = null;

  // --------------------------------
  // CONTROL DE RECURSOS
  // --------------------------------

  private watchId: string | null = null;
  private solicitudRastreo = 0;
  private destruido = false;
  private alertaAbierta = false;

  constructor(
    private zone: NgZone,
    private cdr: ChangeDetectorRef,
    private alertController: AlertController
  ) {}

  private actualizarPantalla(): void {

    if (this.destruido) return;

    this.zone.run(() => {
      this.cdr.detectChanges();
    });
  }

  ionViewDidEnter(): void {

    if (this.mapa) {

      setTimeout(() => {

        if (!this.destruido) {
          this.mapa?.invalidateSize();
        }

      }, 200);
    }
  }

  // DETENER LOS SENSORES AL SALIR
  ionViewWillLeave(): void {

    void this.detenerRastreo();
    void this.acelerometro?.detener();
  }

  // --------------------------------
  // VERIFICAR PERMISOS GPS
  // --------------------------------

  private async verificarPermisos(): Promise<void> {

    if (!Capacitor.isNativePlatform()) return;

    let permisos = await Geolocation.checkPermissions();

    if (permisos.location !== 'granted') {
      permisos = await Geolocation.requestPermissions();
    }

    if (
      permisos.location !== 'granted' &&
      permisos.coarseLocation !== 'granted'
    ) {
      throw new Error('PERMISO_DENEGADO');
    }
  }

  // --------------------------------
  // PROCESAR POSICIÓN
  // --------------------------------

  private procesarPosicion(posicion: Position): void {

    this.latitud = posicion.coords.latitude;
    this.longitud = posicion.coords.longitude;
    this.precision = posicion.coords.accuracy;

    this.ultimaActualizacion = new Date(posicion.timestamp);

    this.verificarGeocerca();

    this.actualizarPantalla();
    this.mostrarUbicacionEnMapa();
  }

  // --------------------------------
  // MANEJO DE ERRORES GPS
  // --------------------------------

  private manejarError(error: unknown): void {

    console.error('Error de geolocalización:', error);

    const codigo = String(
      (error as { code?: string })?.code ?? ''
    ).toUpperCase();

    const detalle = String(
      (error as { message?: string })?.message ?? error
    ).toLowerCase();

    if (
      codigo === 'OS-PLUG-GLOC-0007' ||
      detalle.includes('location services are not enabled') ||
      detalle.includes('disabled') ||
      detalle.includes('not enabled') ||
      detalle.includes('location services')
    ) {

      this.error =
        'Los servicios de ubicación están desactivados. Activa la ubicación del teléfono e inténtalo nuevamente.';

    } else if (
      codigo === 'OS-PLUG-GLOC-0003' ||
      detalle.includes('permiso_denegado') ||
      detalle.includes('denied') ||
      detalle.includes('permission')
    ) {

      this.error =
        'Permiso de ubicación denegado. Actívalo en los ajustes de la aplicación.';

    } else if (
      detalle.includes('timeout') ||
      detalle.includes('unavailable')
    ) {

      this.error =
        'No se obtuvo una posición a tiempo. Revisa la señal GPS.';

    } else {

      this.error =
        'No fue posible obtener la ubicación del dispositivo.';
    }

    this.actualizarPantalla();
  }

  // --------------------------------
  // MOSTRAR ALERTA DE ERROR
  // --------------------------------

  private async mostrarAlertaError(): Promise<void> {

    if (this.destruido || this.alertaAbierta) return;

    this.alertaAbierta = true;

    try {

      const alerta = await this.alertController.create({
        header: 'Problema de ubicación',
        message:
          this.error ||
          'No fue posible obtener la ubicación del dispositivo.',
        buttons: ['Entendido']
      });

      if (this.destruido) {
        await alerta.dismiss();
        return;
      }

      await alerta.present();
      await alerta.onDidDismiss();

    } catch (error) {

      console.error('Error al mostrar la alerta:', error);

    } finally {

      this.alertaAbierta = false;
    }
  }

  // --------------------------------
  // OBTENER UBICACIÓN ACTUAL
  // --------------------------------

  async obtenerUbicacion(): Promise<void> {

    if (
      this.obteniendo ||
      this.rastreando ||
      this.iniciandoRastreo
    ) {
      return;
    }

    this.obteniendo = true;
    this.error = '';
    this.mensaje = 'Obteniendo ubicación del dispositivo.';

    this.actualizarPantalla();

    try {

      await this.verificarPermisos();

      const posicion = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0
      });

      if (this.destruido) return;

      this.procesarPosicion(posicion);

      this.mensaje = 'Ubicación obtenida correctamente.';

    } catch (error) {

      if (!this.destruido) {

        this.manejarError(error);

        this.mensaje = 'No se pudo obtener la ubicación.';

        this.actualizarPantalla();

        await this.mostrarAlertaError();
      }

    } finally {

      this.obteniendo = false;
      this.actualizarPantalla();
    }
  }

  // --------------------------------
  // INICIAR RASTREO CONTINUO
  // --------------------------------

  async iniciarRastreo(): Promise<void> {

    if (
      this.rastreando ||
      this.iniciandoRastreo ||
      this.obteniendo
    ) {
      return;
    }

    const solicitud = ++this.solicitudRastreo;

    this.iniciandoRastreo = true;
    this.actualizaciones = 0;
    this.error = '';
    this.mensaje = 'Iniciando rastreo GPS...';

    this.actualizarPantalla();

    try {

      await this.verificarPermisos();

      const id = await Geolocation.watchPosition(
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
          minimumUpdateInterval: 2000,
          interval: 3000
        },
        (posicion, error) => {

          this.zone.run(() => {

            if (
              this.destruido ||
              solicitud !== this.solicitudRastreo
            ) {
              return;
            }

            if (error) {

              this.manejarError(error);

              this.mensaje = 'Error durante el rastreo.';

              this.actualizarPantalla();
              void this.mostrarAlertaError();

              return;
            }

            if (!posicion) return;

            this.actualizaciones++;

            this.procesarPosicion(posicion);

            this.mensaje =
              'Rastreo activo. Ubicación actualizada.';

            this.actualizarPantalla();
          });
        }
      );

      if (
        this.destruido ||
        solicitud !== this.solicitudRastreo
      ) {

        await Geolocation.clearWatch({ id });
        return;
      }

      this.watchId = id;
      this.rastreando = true;
      this.mensaje = 'Rastreo GPS iniciado.';

    } catch (error) {

      if (!this.destruido) {

        this.manejarError(error);

        this.mensaje = 'No se pudo iniciar el rastreo.';

        this.actualizarPantalla();

        await this.mostrarAlertaError();
      }

    } finally {

      this.iniciandoRastreo = false;
      this.actualizarPantalla();
    }
  }

  // --------------------------------
  // DETENER RASTREO
  // --------------------------------

  async detenerRastreo(): Promise<void> {

    ++this.solicitudRastreo;

    const id = this.watchId;

    this.watchId = null;
    this.rastreando = false;

    if (id) {

      try {

        await Geolocation.clearWatch({ id });

      } catch (error) {

        console.error('Error al detener rastreo:', error);

        if (!this.destruido) {
          this.error =
            'No se pudo confirmar la detención del GPS.';
        }
      }
    }

    if (!this.destruido) {

      this.mensaje = 'Rastreo detenido.';
      this.actualizarPantalla();
    }
  }

  // --------------------------------
  // GEOFENCING CON HAVERSINE
  // --------------------------------

  fijarCentroGeocerca(): void {

    if (
      this.latitud === null ||
      this.longitud === null
    ) {

      this.error =
        'Obtén tu ubicación antes de crear la zona.';

      this.actualizarPantalla();
      return;
    }

    this.centroGeocerca = {
      lat: this.latitud,
      lng: this.longitud
    };

    this.error = '';

    this.verificarGeocerca();
    this.dibujarGeocerca();

    this.actualizarPantalla();
  }

  cambiarRadioGeocerca(radio: number): void {

    this.radioGeocerca = radio;

    this.verificarGeocerca();
    this.dibujarGeocerca();

    this.actualizarPantalla();
  }

  // --------------------------------
  // FÓRMULA DE HAVERSINE
  // --------------------------------

  private calcularDistanciaHaversine(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
  ): number {

    const radioTierra = 6371000;

    const radianes = (grados: number): number =>
      grados * Math.PI / 180;

    const diferenciaLatitud = radianes(lat2 - lat1);
    const diferenciaLongitud = radianes(lon2 - lon1);

    const a =
      Math.sin(diferenciaLatitud / 2) ** 2 +
      Math.cos(radianes(lat1)) *
      Math.cos(radianes(lat2)) *
      Math.sin(diferenciaLongitud / 2) ** 2;

    const c = 2 * Math.atan2(
      Math.sqrt(a),
      Math.sqrt(Math.max(0, 1 - a))
    );

    return radioTierra * c;
  }

  private verificarGeocerca(): void {

    if (
      !this.centroGeocerca ||
      this.latitud === null ||
      this.longitud === null
    ) {

      this.distanciaGeocerca = null;
      this.dentroGeocerca = null;
      return;
    }

    this.distanciaGeocerca = this.calcularDistanciaHaversine(
      this.centroGeocerca.lat,
      this.centroGeocerca.lng,
      this.latitud,
      this.longitud
    );

    this.dentroGeocerca =
      this.distanciaGeocerca <= this.radioGeocerca;
  }

  // --------------------------------
  // DIBUJAR GEOFENCING
  // --------------------------------

  private dibujarGeocerca(): void {

    if (!this.mapa || !this.centroGeocerca) return;

    const centro: L.LatLngExpression = [
      this.centroGeocerca.lat,
      this.centroGeocerca.lng
    ];

    if (!this.circuloGeocerca) {

      this.circuloGeocerca = L.circle(centro, {
        radius: this.radioGeocerca,
        color: '#d97706',
        weight: 2,
        fillColor: '#f59e0b',
        fillOpacity: 0.12,
        dashArray: '6, 4'
      }).addTo(this.mapa);

    } else {

      this.circuloGeocerca.setLatLng(centro);
      this.circuloGeocerca.setRadius(this.radioGeocerca);
    }

    if (!this.marcadorGeocerca) {

      this.marcadorGeocerca = L.circleMarker(centro, {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#d97706',
        fillOpacity: 1
      }).addTo(this.mapa);

      this.marcadorGeocerca.bindPopup(
        'Centro de la zona de seguridad'
      );

    } else {

      this.marcadorGeocerca.setLatLng(centro);
    }
  }

  // --------------------------------
  // MAPA LEAFLET + OPENSTREETMAP
  // --------------------------------

  private mostrarUbicacionEnMapa(): void {

    if (
      this.latitud === null ||
      this.longitud === null ||
      this.precision === null ||
      !this.contenedorMapa
    ) {
      return;
    }

    const posicion: L.LatLngExpression = [
      this.latitud,
      this.longitud
    ];

    try {

      if (!this.mapa) {

        this.mapa = L.map(
          this.contenedorMapa.nativeElement,
          { zoomControl: true }
        ).setView(posicion, 17);

        L.tileLayer(
          'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
          {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
          }
        ).addTo(this.mapa);
      }

      if (!this.marcador) {

        this.marcador = L.circleMarker(posicion, {
          radius: 9,
          color: '#ffffff',
          weight: 3,
          fillColor: '#2878d0',
          fillOpacity: 1
        }).addTo(this.mapa);

        this.marcador.bindPopup('Mi ubicación actual');

      } else {

        this.marcador.setLatLng(posicion);
      }

      if (!this.circuloPrecision) {

        this.circuloPrecision = L.circle(posicion, {
          radius: this.precision,
          color: '#2878d0',
          weight: 2,
          fillColor: '#2878d0',
          fillOpacity: 0.15
        }).addTo(this.mapa);

      } else {

        this.circuloPrecision.setLatLng(posicion);
        this.circuloPrecision.setRadius(this.precision);
      }

      this.dibujarGeocerca();

      this.mapa.setView(posicion, 17);

      this.mapaVisible = true;
      this.actualizarPantalla();

      setTimeout(() => {

        if (!this.destruido) {
          this.mapa?.invalidateSize();
        }

      }, 200);

    } catch (error) {

      console.error('Error al mostrar mapa:', error);

      this.error =
        'Se obtuvo la ubicación, pero no se pudo mostrar el mapa.';

      this.actualizarPantalla();
    }
  }

  // --------------------------------
  // CENTRAR MAPA
  // --------------------------------

  centrarMapa(): void {

    if (
      !this.mapa ||
      this.latitud === null ||
      this.longitud === null
    ) {
      return;
    }

    this.mapa.setView(
      [this.latitud, this.longitud],
      17
    );
  }

  // --------------------------------
  // LIBERAR RECURSOS
  // --------------------------------

  ngOnDestroy(): void {

    this.destruido = true;

    void this.detenerRastreo();
    void this.acelerometro?.detener();

    if (this.mapa) {

      this.mapa.remove();
      this.mapa = null;
    }

    this.marcador = null;
    this.circuloPrecision = null;

    this.marcadorGeocerca = null;
    this.circuloGeocerca = null;
  }
}
