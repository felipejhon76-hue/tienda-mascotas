import { Injectable, computed, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import {
  BleClient,
  dataViewToNumbers,
  numbersToDataView,
  numberToUUID,
  type ScanResult
} from '@capacitor-community/bluetooth-le';

import { ActividadService } from './actividad.service';

/*
 * BluetoothService (Unidad V - Bluetooth Low Energy)
 *
 * Conecta la app con un COLLAR INTELIGENTE (o cualquier periférico BLE) usando
 * el plugin @capacitor-community/bluetooth-le, como indica la guía de la unidad.
 *
 * Servicios GATT que se usan (todos estándar, así se puede probar con un
 * segundo teléfono que emule el collar con la app gratuita "nRF Connect"):
 *
 *   - Battery Service (0x180F)  -> nivel de batería del collar (lectura).
 *   - Heart Rate (0x180D)       -> pulso de la mascota en vivo (notificaciones).
 *   - Nordic UART (6e400001...) -> canal "serial" de texto en ambos sentidos:
 *                                  la app ENVÍA el perfil de la mascota en JSON
 *                                  y RECIBE los mensajes que mande el collar.
 *
 * Todo el estado está en signals (la app no usa zone.js), así los callbacks del
 * plugin, que llegan fuera de Angular, refrescan la vista sin hacer nada extra.
 */

// UUIDs de los servicios y características
export const BATERIA_SERVICIO = numberToUUID(0x180f);
export const BATERIA_NIVEL = numberToUUID(0x2a19);
export const PULSO_SERVICIO = numberToUUID(0x180d);
export const PULSO_MEDICION = numberToUUID(0x2a37);
export const UART_SERVICIO = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const UART_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // la app escribe aquí
export const UART_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // el collar notifica aquí

const DURACION_ESCANEO_MS = 10000;
// Tamaño de cada trozo al escribir: el MTU por defecto de BLE deja 20 bytes útiles
const TAMANO_PAQUETE = 20;

export type EstadoBle = 'inactivo' | 'escaneando' | 'conectando' | 'conectado';

export interface DispositivoBle {
  id: string;
  nombre: string;
  rssi: number | null;       // intensidad de la señal en dBm (más cerca de 0 = más cerca)
  simulado: boolean;
}

export interface MensajeBle {
  id: number;
  sentido: 'enviado' | 'recibido';
  texto: string;
  hora: Date;
}

@Injectable({
  providedIn: 'root'
})
export class BluetoothService {

  private readonly actividad = inject(ActividadService);

  readonly estado = signal<EstadoBle>('inactivo');
  readonly dispositivos = signal<DispositivoBle[]>([]);
  readonly conectado = signal<DispositivoBle | null>(null);
  readonly error = signal<string | null>(null);

  // Datos que llegan del collar
  readonly bateria = signal<number | null>(null);
  readonly pulso = signal<number | null>(null);
  readonly tieneUart = signal(false);
  readonly mensajes = signal<MensajeBle[]>([]);

  readonly escaneando = computed(() => this.estado() === 'escaneando');

  private inicializado = false;
  private temporizadorEscaneo?: ReturnType<typeof setTimeout>;
  private temporizadorDemo?: ReturnType<typeof setInterval>;
  private siguienteMensaje = 1;

  /** En el navegador el plugin usa la Web Bluetooth API: no hay escaneo libre, se usa requestDevice(). */
  private get esWeb(): boolean {
    return Capacitor.getPlatform() === 'web';
  }

  private get demo(): boolean {
    return this.actividad.modoDemo();
  }

  // ---------- 1. INICIALIZAR Y PERMISOS ----------

  private async inicializar() {
    if (this.inicializado) {
      return;
    }

    // initialize() prepara el adaptador y, en Android 12+, pide BLUETOOTH_SCAN y BLUETOOTH_CONNECT.
    // androidNeverForLocation: no se usa el escaneo para ubicar al usuario (no pide GPS en Android 12+).
    await BleClient.initialize({ androidNeverForLocation: true });

    if (!this.esWeb) {
      const encendido = await BleClient.isEnabled();

      if (!encendido && Capacitor.getPlatform() === 'android') {
        await BleClient.requestEnable(); // muestra el diálogo del sistema "Activar Bluetooth"
      }
    }

    this.inicializado = true;
  }

  // ---------- 2. ESCANEAR ----------

  async escanear(): Promise<void> {
    if (this.estado() === 'escaneando') {
      return;
    }

    this.error.set(null);
    this.dispositivos.set([]);

    if (this.demo) {
      this.escanearDemo();
      return;
    }

    try {
      await this.inicializar();

      if (this.esWeb) {
        // Chrome muestra su propio selector de dispositivos
        this.estado.set('escaneando');
        const dispositivo = await BleClient.requestDevice({
          optionalServices: [BATERIA_SERVICIO, PULSO_SERVICIO, UART_SERVICIO]
        });

        this.agregarDispositivo({
          id: dispositivo.deviceId,
          nombre: dispositivo.name || 'Sin nombre',
          rssi: null,
          simulado: false
        });
        this.estado.set('inactivo');
        return;
      }

      this.estado.set('escaneando');
      this.actividad.anotar('bluetooth', 'Escaneando dispositivos cercanos (10 s)...');

      await BleClient.requestLEScan({ allowDuplicates: false }, (resultado: ScanResult) => {
        this.agregarDispositivo({
          id: resultado.device.deviceId,
          nombre: resultado.localName || resultado.device.name || 'Sin nombre',
          rssi: resultado.rssi ?? null,
          simulado: false
        });
      });

      this.temporizadorEscaneo = setTimeout(() => void this.detenerEscaneo(), DURACION_ESCANEO_MS);

    } catch (error) {
      this.estado.set('inactivo');
      this.mostrarError('No se pudo escanear', error);
    }
  }

  async detenerEscaneo(): Promise<void> {
    clearTimeout(this.temporizadorEscaneo);

    if (this.estado() !== 'escaneando') {
      return;
    }

    if (!this.demo && !this.esWeb) {
      await BleClient.stopLEScan().catch(() => undefined);
    }

    this.estado.set('inactivo');
    this.actividad.anotar('bluetooth', `Escaneo terminado: ${this.dispositivos().length} dispositivo(s)`);
  }

  /** Agrega el dispositivo o actualiza su señal si ya estaba. Los que tienen nombre y mejor señal van primero. */
  private agregarDispositivo(nuevo: DispositivoBle) {
    this.dispositivos.update(lista => {
      const sinRepetir = lista.filter(d => d.id !== nuevo.id);

      return [...sinRepetir, nuevo].sort((a, b) => {
        const conNombreA = a.nombre === 'Sin nombre' ? 1 : 0;
        const conNombreB = b.nombre === 'Sin nombre' ? 1 : 0;

        return conNombreA - conNombreB || (b.rssi ?? -999) - (a.rssi ?? -999);
      });
    });
  }

  // ---------- 3. CONECTAR Y DESCUBRIR SERVICIOS ----------

  async conectar(dispositivo: DispositivoBle): Promise<void> {
    await this.detenerEscaneo();

    if (this.conectado()) {
      await this.desconectar();
    }

    this.error.set(null);
    this.estado.set('conectando');
    this.actividad.anotar('bluetooth', `Conectando con ${dispositivo.nombre}...`);

    if (dispositivo.simulado) {
      setTimeout(() => this.conectarDemo(dispositivo), 900);
      return;
    }

    try {
      await this.inicializar();

      // El segundo parámetro avisa si el collar se desconecta solo (fuera de rango, sin batería...)
      await BleClient.connect(dispositivo.id, id => this.alDesconectarse(id));

      const servicios = await BleClient.getServices(dispositivo.id);
      const uuids = servicios.map(s => s.uuid.toLowerCase());

      this.conectado.set(dispositivo);
      this.estado.set('conectado');
      this.actividad.anotar('bluetooth', `Conectado a ${dispositivo.nombre} (${servicios.length} servicios GATT)`);

      if (uuids.includes(BATERIA_SERVICIO)) {
        await this.leerBateria();
      }

      if (uuids.includes(PULSO_SERVICIO)) {
        await BleClient.startNotifications(dispositivo.id, PULSO_SERVICIO, PULSO_MEDICION, valor => {
          this.pulso.set(this.interpretarPulso(valor));
        });
      }

      if (uuids.includes(UART_SERVICIO)) {
        this.tieneUart.set(true);
        await BleClient.startNotifications(dispositivo.id, UART_SERVICIO, UART_TX, valor => {
          const texto = new TextDecoder().decode(new Uint8Array(dataViewToNumbers(valor)));
          this.agregarMensaje('recibido', texto.trim());
        });
      }

    } catch (error) {
      this.estado.set('inactivo');
      this.conectado.set(null);
      this.mostrarError(`No se pudo conectar con ${dispositivo.nombre}`, error);
      await BleClient.disconnect(dispositivo.id).catch(() => undefined);
    }
  }

  async leerBateria(): Promise<void> {
    const dispositivo = this.conectado();

    if (!dispositivo) {
      return;
    }

    if (dispositivo.simulado) {
      this.bateria.set(Math.max(5, (this.bateria() ?? 90) - 1));
      return;
    }

    try {
      const valor = await BleClient.read(dispositivo.id, BATERIA_SERVICIO, BATERIA_NIVEL);
      this.bateria.set(valor.getUint8(0));
      this.actividad.anotar('bluetooth', `Batería del collar: ${valor.getUint8(0)} %`);
    } catch (error) {
      this.mostrarError('No se pudo leer la batería', error);
    }
  }

  /** Formato de la característica 0x2A37: el bit 0 del primer byte indica si el valor ocupa 1 o 2 bytes. */
  private interpretarPulso(valor: DataView): number {
    const dosBytes = (valor.getUint8(0) & 0x01) === 0x01;

    return dosBytes ? valor.getUint16(1, true) : valor.getUint8(1);
  }

  // ---------- 4. ENVIAR DATOS (JSON) ----------

  /** Envía un objeto como texto JSON por el canal UART, en trozos de 20 bytes y terminado en salto de línea. */
  async enviarJson(datos: object, descripcion: string): Promise<boolean> {
    const dispositivo = this.conectado();

    if (!dispositivo || !this.tieneUart()) {
      return false;
    }

    const texto = JSON.stringify(datos);

    if (dispositivo.simulado) {
      this.agregarMensaje('enviado', descripcion);
      setTimeout(() => this.agregarMensaje('recibido', `OK: ${descripcion} guardado en el collar`), 1000);
      return true;
    }

    try {
      const bytes = Array.from(new TextEncoder().encode(texto + '\n'));

      for (let inicio = 0; inicio < bytes.length; inicio += TAMANO_PAQUETE) {
        const paquete = numbersToDataView(bytes.slice(inicio, inicio + TAMANO_PAQUETE));
        await BleClient.write(dispositivo.id, UART_SERVICIO, UART_RX, paquete);
      }

      this.agregarMensaje('enviado', `${descripcion} (${bytes.length} bytes)`);
      return true;

    } catch (error) {
      this.mostrarError('No se pudieron enviar los datos', error);
      return false;
    }
  }

  // ---------- 5. DESCONEXIÓN ----------

  async desconectar(): Promise<void> {
    const dispositivo = this.conectado();

    if (!dispositivo) {
      return;
    }

    if (!dispositivo.simulado) {
      await BleClient.disconnect(dispositivo.id).catch(() => undefined);
    }

    this.limpiarConexion();
    this.actividad.anotar('bluetooth', `Desconectado de ${dispositivo.nombre}`);
  }

  /** Lo llama el plugin cuando la conexión se pierde sin que el usuario la cierre. */
  private alDesconectarse(id: string) {
    const dispositivo = this.conectado();

    if (dispositivo?.id !== id) {
      return;
    }

    this.limpiarConexion();
    this.error.set(`Se perdió la conexión con ${dispositivo.nombre}. Acércate y vuelve a conectar.`);
    this.actividad.anotar('bluetooth', `${dispositivo.nombre} se desconectó (fuera de rango o sin batería)`);
  }

  private limpiarConexion() {
    clearInterval(this.temporizadorDemo);
    this.conectado.set(null);
    this.estado.set('inactivo');
    this.bateria.set(null);
    this.pulso.set(null);
    this.tieneUart.set(false);
  }

  // ---------- UTILIDADES ----------

  /** Distancia aproximada a partir del RSSI (modelo de pérdida en espacio libre, potencia a 1 m = -59 dBm). */
  distanciaAproximada(rssi: number | null): string {
    if (rssi === null) {
      return 'distancia desconocida';
    }

    const metros = Math.pow(10, (-59 - rssi) / (10 * 2));

    return metros < 1 ? 'a menos de 1 m' : `a unos ${metros.toFixed(1)} m`;
  }

  private agregarMensaje(sentido: MensajeBle['sentido'], texto: string) {
    if (!texto) {
      return;
    }

    this.mensajes.update(lista => [
      { id: this.siguienteMensaje++, sentido, texto, hora: new Date() },
      ...lista
    ].slice(0, 20));

    this.actividad.anotar('bluetooth', `${sentido === 'enviado' ? 'Enviado' : 'Recibido'}: ${texto}`);
  }

  private mostrarError(contexto: string, error: unknown) {
    const detalle = error instanceof Error ? error.message : String(error);
    this.error.set(`${contexto}: ${detalle}`);
    this.actividad.anotar('bluetooth', `Error - ${contexto}: ${detalle}`);
  }

  // ---------- MODO DEMOSTRACIÓN ----------
  // Simula un collar para mostrar el flujo completo en un PC o emulador sin Bluetooth.

  private escanearDemo() {
    this.estado.set('escaneando');
    this.actividad.anotar('bluetooth', 'Escaneando (modo demostración)...');

    const encontrados: DispositivoBle[] = [
      { id: 'DE:MO:00:00:00:01', nombre: 'PetCollar Max', rssi: -58, simulado: true },
      { id: 'DE:MO:00:00:00:02', nombre: 'PetScale Báscula', rssi: -71, simulado: true },
      { id: 'DE:MO:00:00:00:03', nombre: 'Sin nombre', rssi: -90, simulado: true }
    ];

    encontrados.forEach((dispositivo, i) => {
      setTimeout(() => {
        if (this.estado() === 'escaneando') {
          this.agregarDispositivo(dispositivo);
        }
      }, 600 * (i + 1));
    });

    this.temporizadorEscaneo = setTimeout(() => void this.detenerEscaneo(), 2500);
  }

  private conectarDemo(dispositivo: DispositivoBle) {
    this.conectado.set(dispositivo);
    this.estado.set('conectado');
    this.bateria.set(87);
    this.pulso.set(96);
    this.tieneUart.set(true);
    this.actividad.anotar('bluetooth', `Conectado a ${dispositivo.nombre} (3 servicios GATT, simulado)`);

    // El "collar" manda el pulso cada 2 segundos
    this.temporizadorDemo = setInterval(() => {
      this.pulso.set(88 + Math.round(Math.random() * 20));
    }, 2000);
  }
}
