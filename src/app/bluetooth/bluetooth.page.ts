
import {
  Component,
  NgZone,
  OnDestroy,
  ChangeDetectorRef
} from '@angular/core';

import { CommonModule } from '@angular/common';

import {
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  IonButtons,
  IonBackButton,
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonSpinner
} from '@ionic/angular';

import {
  BleClient,
  BleDevice,
  ScanResult
} from '@capacitor-community/bluetooth-le';

@Component({
  selector: 'app-bluetooth',
  templateUrl: './bluetooth.page.html',
  styleUrls: ['./bluetooth.page.scss'],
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
    IonList,
    IonItem,
    IonLabel,
    IonNote,
    IonSpinner
  ]
})
export class BluetoothPage implements OnDestroy {

  dispositivos: BleDevice[] = [];

  buscando = false;
  conectando = false;
  enviando = false;

  dispositivoConectado: string | null = null;

  mensaje = 'Presiona Buscar dispositivos para comenzar.';
  mensajeEnviado = '';
  error = '';

  private temporizador?: ReturnType<typeof setTimeout>;
  private desconexionManual = false;
  private destruido = false;

  private readonly SERVICIO_UUID =
    '0000aaa0-0000-1000-8000-aabbccddeeff';

  private readonly CARACTERISTICA_UUID =
    '0000aaa2-0000-1000-8000-aabbccddeeff';

  constructor(
    private zone: NgZone,
    private cdr: ChangeDetectorRef
  ) {}

  private actualizarPantalla(): void {
    if (this.destruido) return;

    this.zone.run(() => {
      this.cdr.detectChanges();
    });
  }

  async buscarDispositivos(): Promise<void> {

    if (
      this.buscando ||
      this.conectando ||
      this.dispositivoConectado
    ) {
      return;
    }

    this.dispositivos = [];
    this.error = '';
    this.mensajeEnviado = '';
    this.mensaje = 'Buscando dispositivos cercanos...';
    this.buscando = true;

    this.actualizarPantalla();

    try {

      await BleClient.initialize({
        androidNeverForLocation: true
      });

      const activado = await BleClient.isEnabled();

      if (!activado) {
        this.mensaje = 'Activa Bluetooth en tu celular.';
        this.buscando = false;
        this.actualizarPantalla();
        return;
      }

      await BleClient.requestLEScan(
        { services: [] },
        (resultado: ScanResult) => {

          this.zone.run(() => {

            const dispositivo = resultado.device;

            const existe = this.dispositivos.some(
              d => d.deviceId === dispositivo.deviceId
            );

            if (!existe) {
              this.dispositivos.push(dispositivo);
              this.actualizarPantalla();
            }

          });

        }
      );

      this.temporizador = setTimeout(() => {
        void this.detenerBusqueda();
      }, 10000);

    } catch (error) {

      console.error('Error al buscar dispositivos:', error);

      this.error =
        'No se pudo iniciar la búsqueda. Revisa los permisos Bluetooth.';

      this.buscando = false;
      this.actualizarPantalla();

    }
  }

  async detenerBusqueda(): Promise<void> {

    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = undefined;
    }

    if (!this.buscando) return;

    try {
      await BleClient.stopLEScan();
    } catch (error) {
      console.error('Error al detener el escaneo:', error);
    }

    this.zone.run(() => {

      this.buscando = false;

      this.mensaje = this.dispositivos.length > 0
        ? `Se encontraron ${this.dispositivos.length} dispositivos.`
        : 'No se encontraron dispositivos BLE.';

      this.actualizarPantalla();

    });
  }

  async conectar(dispositivo: BleDevice): Promise<void> {

    if (this.conectando || this.dispositivoConectado) {
      return;
    }

    await this.detenerBusqueda();

    this.conectando = true;
    this.error = '';
    this.mensajeEnviado = '';
    this.mensaje = 'Conectando...';
    this.desconexionManual = false;

    this.actualizarPantalla();

    try {

      await BleClient.connect(
        dispositivo.deviceId,
        () => {

          this.zone.run(() => {

            this.dispositivoConectado = null;
            this.mensajeEnviado = '';

            if (!this.desconexionManual) {
              this.mensaje = 'El dispositivo se ha desconectado.';
            }

            this.actualizarPantalla();

          });

        }
      );

      this.zone.run(() => {

        this.dispositivoConectado = dispositivo.deviceId;
        this.mensaje = 'Dispositivo conectado correctamente.';

        this.actualizarPantalla();

      });

    } catch (error) {

      console.error('Error de conexión:', error);

      this.error = 'No fue posible conectar con este dispositivo.';
      this.mensaje = 'Error de conexión.';

      this.actualizarPantalla();

    } finally {

      this.conectando = false;
      this.actualizarPantalla();

    }
  }

  async enviarMensaje(): Promise<void> {

    if (!this.dispositivoConectado || this.enviando) {
      return;
    }

    const deviceId = this.dispositivoConectado;
    const texto = 'Hola desde Tienda';

    this.enviando = true;
    this.error = '';
    this.mensajeEnviado = '';
    this.mensaje = 'Enviando mensaje Bluetooth...';

    this.actualizarPantalla();

    try {

      const servicios = await BleClient.getServices(deviceId);

      const servicio = servicios.find(
        s => s.uuid.toLowerCase() === this.SERVICIO_UUID
      );

      if (!servicio) {
        throw new Error(
          'No se encontró Test Service en el dispositivo.'
        );
      }

      const caracteristica = servicio.characteristics.find(
        c => c.uuid.toLowerCase() === this.CARACTERISTICA_UUID
      );

      if (!caracteristica || !caracteristica.properties.write) {
        throw new Error(
          'La característica no admite escritura.'
        );
      }

      const bytes = new TextEncoder().encode(texto);

      const datos = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength
      );

      await BleClient.write(
        deviceId,
        this.SERVICIO_UUID,
        this.CARACTERISTICA_UUID,
        datos
      );

      this.mensajeEnviado = texto;
      this.mensaje = 'Mensaje enviado por Bluetooth LE.';

    } catch (error) {

      console.error('Error al enviar el mensaje:', error);

      this.error = error instanceof Error
        ? error.message
        : 'No fue posible enviar el mensaje.';

      this.mensaje = 'Error al enviar datos.';

    } finally {

      this.enviando = false;
      this.actualizarPantalla();

    }
  }

  async desconectar(): Promise<void> {

    if (!this.dispositivoConectado || this.enviando) {
      return;
    }

    const deviceId = this.dispositivoConectado;

    this.desconexionManual = true;
    this.error = '';
    this.mensaje = 'Desconectando...';

    this.actualizarPantalla();

    try {

      await BleClient.disconnect(deviceId);

      this.dispositivoConectado = null;
      this.mensajeEnviado = '';
      this.mensaje = 'Dispositivo desconectado correctamente.';

      this.actualizarPantalla();

    } catch (error) {

      console.error('Error al desconectar:', error);

      this.desconexionManual = false;
      this.error = 'No fue posible desconectar el dispositivo.';

      this.actualizarPantalla();

    }
  }

  ngOnDestroy(): void {

    this.destruido = true;

    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = undefined;
    }

    if (this.buscando) {
      void BleClient.stopLEScan().catch(console.error);
    }

    if (this.dispositivoConectado) {
      void BleClient.disconnect(this.dispositivoConectado)
        .catch(console.error);
    }
  }
}
