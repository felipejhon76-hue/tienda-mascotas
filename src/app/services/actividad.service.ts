import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';

export type OrigenActividad = 'bluetooth' | 'nfc' | 'sistema';

export interface Actividad {
  id: number;
  hora: Date;
  origen: OrigenActividad;
  texto: string;
}

/*
 * ActividadService (Unidad V - Conectividad entre dispositivos)
 *
 * Lo comparten BluetoothService y NfcService para:
 *  1. Llevar un registro de lo que pasa (escaneos, conexiones, lecturas NFC...).
 *     La pantalla "Conectar" lo muestra como historial, sirve para depurar.
 *  2. Saber si se usa el "modo demostración": simula los dispositivos cuando
 *     la app corre en un PC o en un teléfono sin el hardware necesario.
 */
@Injectable({
  providedIn: 'root'
})
export class ActividadService {

  /** En el navegador de escritorio no hay NFC y casi nunca hay collares BLE cerca. */
  readonly modoDemo = signal<boolean>(Capacitor.getPlatform() === 'web');

  readonly registro = signal<Actividad[]>([]);

  private siguienteId = 1;

  anotar(origen: OrigenActividad, texto: string): void {
    const entrada: Actividad = {
      id: this.siguienteId++,
      hora: new Date(),
      origen,
      texto
    };

    // Las más recientes arriba; guardo solo las últimas 30
    this.registro.update(lista => [entrada, ...lista].slice(0, 30));
  }

  limpiar(): void {
    this.registro.set([]);
  }
}
