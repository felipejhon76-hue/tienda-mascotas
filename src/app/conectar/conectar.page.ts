import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonMenuButton,
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonList,
  IonItem,
  IonIcon,
  IonButton,
  IonSpinner,
  IonToggle,
  IonSelect,
  IonSelectOption,
  IonInput,
  IonNote,
  IonProgressBar,
  ToastController
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  bluetoothOutline,
  radioOutline,
  batteryHalfOutline,
  heartOutline,
  sendOutline,
  closeCircleOutline,
  refreshOutline,
  searchOutline,
  callOutline,
  cellularOutline,
  arrowUpOutline,
  arrowDownOutline,
  createOutline,
  scanOutline,
  flaskOutline,
  listOutline,
  pawOutline,
  checkmarkCircleOutline,
  alertCircleOutline
} from 'ionicons/icons';

import { ActividadService } from '../services/actividad.service';
import type { DispositivoBle } from '../services/bluetooth.service';
import { BluetoothService } from '../services/bluetooth.service';
import { CuentaService } from '../services/cuenta.service';
import { NfcService } from '../services/nfc.service';

type Seccion = 'bluetooth' | 'nfc';

/*
 * Pantalla "Conectar dispositivos" (Unidad V - Conectividad).
 *
 * Pestaña Bluetooth: busca el collar inteligente, se conecta, muestra batería
 *                    y pulso en vivo y le envía el perfil de la mascota (JSON).
 * Pestaña NFC:       lee la placa NFC de una mascota encontrada o graba la
 *                    placa de una de mis mascotas.
 */
@Component({
  selector: 'app-conectar',
  templateUrl: 'conectar.page.html',
  styleUrls: ['conectar.page.scss'],
  standalone: true,
  imports: [
    DatePipe,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonMenuButton,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    IonCard,
    IonCardHeader,
    IonCardTitle,
    IonCardSubtitle,
    IonCardContent,
    IonList,
    IonItem,
    IonIcon,
    IonButton,
    IonSpinner,
    IonToggle,
    IonSelect,
    IonSelectOption,
    IonInput,
    IonNote,
    IonProgressBar
  ]
})
export class ConectarPage {

  readonly actividad = inject(ActividadService);
  readonly ble = inject(BluetoothService);
  readonly nfc = inject(NfcService);
  readonly cuenta = inject(CuentaService);
  private readonly toastController = inject(ToastController);

  readonly seccion = signal<Seccion>('bluetooth');

  // Mascota elegida (se usa para enviar por Bluetooth y para grabar la placa NFC)
  readonly mascotaId = signal<number | null>(this.cuenta.mascotas()[0]?.id ?? null);
  readonly mascota = computed(() =>
    this.cuenta.mascotas().find(m => m.id === this.mascotaId()) ?? null
  );

  // Datos de contacto que se graban en la placa
  readonly dueno = signal('');
  readonly telefono = signal('');

  constructor() {
    addIcons({
      bluetoothOutline,
      radioOutline,
      batteryHalfOutline,
      heartOutline,
      sendOutline,
      closeCircleOutline,
      refreshOutline,
      searchOutline,
      callOutline,
      cellularOutline,
      arrowUpOutline,
      arrowDownOutline,
      createOutline,
      scanOutline,
      flaskOutline,
      listOutline,
      pawOutline,
      checkmarkCircleOutline,
      alertCircleOutline
    });
  }

  ionViewWillLeave(): void {
    // Al salir de la pantalla se detiene lo que esté esperando hardware
    void this.ble.detenerEscaneo();
    this.nfc.cancelar();
  }

  cambiarSeccion(valor: unknown): void {
    this.seccion.set(valor === 'nfc' ? 'nfc' : 'bluetooth');
  }

  cambiarModoDemo(activo: boolean): void {
    void this.ble.desconectar();
    this.nfc.cancelar();
    this.actividad.modoDemo.set(activo);
    this.actividad.anotar('sistema', activo ? 'Modo demostración activado' : 'Usando hardware real');
  }

  elegirMascota(valor: unknown): void {
    this.mascotaId.set(typeof valor === 'number' ? valor : Number(valor));
  }

  // ---------- BLUETOOTH ----------

  /** De 1 a 4 "rayitas" según la intensidad de la señal. */
  barrasSenal(dispositivo: DispositivoBle): number {
    const rssi = dispositivo.rssi;

    if (rssi === null) return 2;
    if (rssi > -60) return 4;
    if (rssi > -70) return 3;
    if (rssi > -85) return 2;
    return 1;
  }

  async enviarPerfil(): Promise<void> {
    const mascota = this.mascota();

    if (!mascota) {
      return;
    }

    const enviado = await this.ble.enviarJson(
      {
        tipo: 'perfil',
        nombre: mascota.nombre,
        especie: mascota.especie,
        raza: mascota.raza,
        edad: mascota.edad,
        vacunaAlDia: mascota.vacunaAlDia
      },
      `Perfil de ${mascota.nombre}`
    );

    if (enviado) {
      await this.avisar(`Perfil de ${mascota.nombre} enviado al collar`);
    }
  }

  // ---------- NFC ----------

  puedeGrabar(): boolean {
    return !!this.mascota() && this.dueno().trim().length > 1 && this.telefono().trim().length > 6;
  }

  grabarPlaca(): void {
    const mascota = this.mascota();

    if (!mascota || !this.puedeGrabar()) {
      return;
    }

    void this.nfc.escribir(
      this.nfc.crearPlaca(mascota, this.dueno().trim(), this.telefono().trim())
    );
  }

  enlaceTelefono(telefono: string): string {
    return 'tel:' + telefono.replace(/[^\d+]/g, '');
  }

  textoSoporteNfc(): string {
    switch (this.nfc.soporte) {
      case 'nativo':
        return 'NFC nativo de Android (phonegap-nfc)';
      case 'web':
        return 'Web NFC de Chrome';
      default:
        return 'Este equipo no tiene NFC';
    }
  }

  private async avisar(mensaje: string) {
    const toast = await this.toastController.create({
      message: mensaje,
      duration: 2000,
      position: 'bottom'
    });

    await toast.present();
  }
}
