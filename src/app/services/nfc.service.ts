import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';

import { ActividadService } from './actividad.service';
import type { Especie, Mascota } from './cuenta.service';

/*
 * NfcService (Unidad V - NFC)
 *
 * Caso de uso: PLACA DE IDENTIFICACIÓN NFC en el collar de la mascota.
 *  - ESCRIBIR: el dueño graba en la placa los datos de su mascota y su teléfono.
 *  - LEER: quien encuentre una mascota perdida acerca su teléfono a la placa
 *          y ve el nombre de la mascota y a quién llamar.
 *
 * Formato NDEF que se graba (2 registros):
 *   1. Registro de TEXTO legible por cualquier teléfono, aunque no tenga la app.
 *   2. Registro MIME "application/json" con los datos que esta app interpreta.
 *
 * Según dónde corra la app se usa una de estas vías:
 *   - Android (Capacitor): plugin Cordova phonegap-nfc (objetos globales nfc y ndef).
 *   - Chrome para Android (web): Web NFC API (NDEFReader).
 *   - PC / sin NFC: modo demostración.
 */

/** Datos guardados en la placa. Claves cortas para que quepan en etiquetas NTAG215/216. */
export interface PlacaMascota {
  app: 'tm';
  n: string;   // nombre de la mascota
  e: Especie;  // especie
  r: string;   // raza
  d: string;   // dueño
  t: string;   // teléfono del dueño
  v: 0 | 1;    // vacunas al día
}

export interface LecturaNfc {
  hora: Date;
  idEtiqueta: string;
  placa: PlacaMascota | null;   // null si la etiqueta no es de esta app
  textos: string[];             // registros de texto encontrados
}

export type ModoNfc = 'inactivo' | 'leyendo' | 'escribiendo';
export type SoporteNfc = 'nativo' | 'web' | 'ninguno';

const TIPO_JSON = 'application/json';

// --- Tipos mínimos de phonegap-nfc (no trae definiciones TypeScript) ---
interface RegistroNdefNativo {
  tnf: number;
  type: number[];
  payload: number[];
}

interface EventoNfcNativo {
  tag: { id?: number[]; ndefMessage?: RegistroNdefNativo[] };
}

interface PhonegapNfc {
  enabled(ok: () => void, fallo: (motivo: string) => void): void;
  showSettings(): void;
  addNdefListener(callback: (e: EventoNfcNativo) => void, ok?: () => void, fallo?: (e: unknown) => void): void;
  addNdefFormatableListener(callback: (e: EventoNfcNativo) => void, ok?: () => void, fallo?: (e: unknown) => void): void;
  write(mensaje: unknown[], ok: () => void, fallo: (e: unknown) => void): void;
  bytesToString(bytes: number[]): string;
  bytesToHexString(bytes: number[]): string;
}

interface PhonegapNdef {
  TNF_WELL_KNOWN: number;
  TNF_MIME_MEDIA: number;
  textRecord(texto: string): unknown;
  mimeMediaRecord(tipo: string, contenido: string): unknown;
  textHelper: { decodePayload(bytes: number[]): string };
}

// --- Tipos mínimos de Web NFC (Chrome Android) ---
interface RegistroWebNfc {
  recordType: string;
  mediaType?: string;
  encoding?: string;
  data?: DataView;
}

interface LectorWebNfc {
  scan(opciones?: { signal?: AbortSignal }): Promise<void>;
  write(mensaje: { records: object[] }, opciones?: { signal?: AbortSignal }): Promise<void>;
  onreading: ((e: { serialNumber: string; message: { records: RegistroWebNfc[] } }) => void) | null;
  onreadingerror: (() => void) | null;
}

type VentanaConNfc = Window & {
  nfc?: PhonegapNfc;
  ndef?: PhonegapNdef;
  NDEFReader?: new () => LectorWebNfc;
};

@Injectable({
  providedIn: 'root'
})
export class NfcService {

  private readonly actividad = inject(ActividadService);

  readonly modo = signal<ModoNfc>('inactivo');
  readonly ultimaLectura = signal<LecturaNfc | null>(null);
  readonly error = signal<string | null>(null);
  readonly exito = signal<string | null>(null);

  private escuchandoNativo = false;
  private mensajePendiente: unknown[] | null = null;   // lo que se grabará en la próxima etiqueta (nativo)
  private descripcionPendiente = '';
  private cancelacionWeb?: AbortController;
  private temporizadorDemo?: ReturnType<typeof setTimeout>;

  private get ventana(): VentanaConNfc {
    return window as VentanaConNfc;
  }

  get soporte(): SoporteNfc {
    if (Capacitor.isNativePlatform() && this.ventana.nfc) {
      return 'nativo';
    }

    if (this.ventana.NDEFReader) {
      return 'web';
    }

    return 'ninguno';
  }

  private get demo(): boolean {
    return this.actividad.modoDemo();
  }

  /** Si no hay NFC y no se está en modo demostración, avisa y devuelve false. */
  private hayNfc(): boolean {
    if (this.demo || this.soporte !== 'ninguno') {
      return true;
    }

    this.fallar('Este dispositivo no tiene NFC', 'usa un teléfono Android con NFC o activa el modo demostración');
    return false;
  }

  // ---------- CONVERSIÓN MASCOTA <-> PLACA ----------

  crearPlaca(mascota: Mascota, dueno: string, telefono: string): PlacaMascota {
    return {
      app: 'tm',
      n: mascota.nombre,
      e: mascota.especie,
      r: mascota.raza,
      d: dueno,
      t: telefono,
      v: mascota.vacunaAlDia ? 1 : 0
    };
  }

  private textoLegible(placa: PlacaMascota): string {
    return `Hola, soy ${placa.n} (${placa.e}). Si me encuentras, llama a ${placa.d}: ${placa.t}`;
  }

  // ---------- LEER ----------

  async leer(): Promise<void> {
    this.prepararOperacion('leyendo');

    if (!this.hayNfc()) {
      return;
    }

    this.actividad.anotar('nfc', 'Esperando una placa NFC para leer...');

    if (this.demo) {
      this.temporizadorDemo = setTimeout(() => this.lecturaDemo(), 1800);
      return;
    }

    if (this.soporte === 'nativo') {
      await this.escucharNativo();
      return;
    }

    await this.escanearWeb();
  }

  // ---------- ESCRIBIR ----------

  async escribir(placa: PlacaMascota): Promise<void> {
    this.prepararOperacion('escribiendo');

    if (!this.hayNfc()) {
      return;
    }

    this.descripcionPendiente = `Placa de ${placa.n} grabada correctamente`;
    this.actividad.anotar('nfc', `Acerca una placa NFC para grabar los datos de ${placa.n}...`);

    const json = JSON.stringify(placa);
    const texto = this.textoLegible(placa);

    if (this.demo) {
      this.temporizadorDemo = setTimeout(() => this.terminarConExito(), 1800);
      return;
    }

    if (this.soporte === 'nativo') {
      const ndef = this.ventana.ndef!;
      this.mensajePendiente = [ndef.textRecord(texto), ndef.mimeMediaRecord(TIPO_JSON, json)];
      await this.escucharNativo();
      return;
    }

    // Web NFC: write() espera a que se acerque la etiqueta
    try {
      const lector = new this.ventana.NDEFReader!();
      await lector.write(
        {
          records: [
            { recordType: 'text', data: texto },
            { recordType: 'mime', mediaType: TIPO_JSON, data: new TextEncoder().encode(json) }
          ]
        },
        { signal: this.cancelacionWeb?.signal }
      );
      this.terminarConExito();
    } catch (error) {
      this.fallar('No se pudo grabar la placa', error);
    }
  }

  cancelar(): void {
    if (this.modo() === 'inactivo') {
      return;
    }

    clearTimeout(this.temporizadorDemo);
    this.cancelacionWeb?.abort();
    this.mensajePendiente = null;
    this.modo.set('inactivo');
    this.actividad.anotar('nfc', 'Operación NFC cancelada');
  }

  // ---------- ANDROID NATIVO (phonegap-nfc) ----------

  private async escucharNativo() {
    const nfc = this.ventana.nfc!;

    // 1) ¿El NFC está encendido?
    const encendido = await new Promise<boolean>(resolver =>
      nfc.enabled(() => resolver(true), () => resolver(false))
    );

    if (!encendido) {
      this.fallar('El NFC está apagado', 'actívalo en Ajustes y vuelve a intentar');
      nfc.showSettings();
      return;
    }

    // 2) Los listeners se registran una sola vez y quedan activos; el "modo" decide qué hacer
    if (this.escuchandoNativo) {
      return;
    }

    const alDetectar = (evento: EventoNfcNativo) => this.etiquetaNativa(evento);

    nfc.addNdefListener(alDetectar, undefined, e => this.fallar('No se pudo iniciar el lector NFC', e));
    // Las etiquetas vírgenes (sin formato NDEF) llegan por este otro listener
    nfc.addNdefFormatableListener(alDetectar, undefined, e => this.fallar('No se pudo iniciar el lector NFC', e));

    this.escuchandoNativo = true;
  }

  private etiquetaNativa(evento: EventoNfcNativo) {
    const nfc = this.ventana.nfc!;
    const ndef = this.ventana.ndef!;
    const idEtiqueta = evento.tag.id ? nfc.bytesToHexString(evento.tag.id) : 'desconocido';

    if (this.modo() === 'escribiendo' && this.mensajePendiente) {
      // En Android, write() graba en la etiqueta que se acaba de detectar
      nfc.write(
        this.mensajePendiente,
        () => this.terminarConExito(),
        e => this.fallar('No se pudo grabar la placa (¿etiqueta muy pequeña o protegida?)', e)
      );
      return;
    }

    if (this.modo() !== 'leyendo') {
      return;
    }

    const textos: string[] = [];
    let placa: PlacaMascota | null = null;

    for (const registro of evento.tag.ndefMessage ?? []) {
      const tipo = nfc.bytesToString(registro.type);

      if (registro.tnf === ndef.TNF_WELL_KNOWN && tipo === 'T') {
        textos.push(ndef.textHelper.decodePayload(registro.payload));
      }

      if (registro.tnf === ndef.TNF_MIME_MEDIA && tipo === TIPO_JSON) {
        placa = this.interpretarJson(nfc.bytesToString(registro.payload));
      }
    }

    this.registrarLectura({ hora: new Date(), idEtiqueta, placa, textos });
  }

  // ---------- WEB NFC (Chrome Android) ----------

  private async escanearWeb() {
    try {
      const lector = new this.ventana.NDEFReader!();
      await lector.scan({ signal: this.cancelacionWeb?.signal });

      lector.onreadingerror = () => this.fallar('No se pudo leer la etiqueta', 'intenta de nuevo');
      lector.onreading = evento => {
        if (this.modo() !== 'leyendo') {
          return;
        }

        const textos: string[] = [];
        let placa: PlacaMascota | null = null;

        for (const registro of evento.message.records) {
          const contenido = new TextDecoder(registro.encoding || 'utf-8').decode(registro.data);

          if (registro.recordType === 'text') {
            textos.push(contenido);
          }

          if (registro.recordType === 'mime' && registro.mediaType === TIPO_JSON) {
            placa = this.interpretarJson(contenido);
          }
        }

        this.cancelacionWeb?.abort(); // una lectura por vez
        this.registrarLectura({ hora: new Date(), idEtiqueta: evento.serialNumber, placa, textos });
      };
    } catch (error) {
      this.fallar('No se pudo iniciar Web NFC', error);
    }
  }

  // ---------- COMUNES ----------

  private prepararOperacion(modo: ModoNfc) {
    this.cancelar();
    this.error.set(null);
    this.exito.set(null);
    this.cancelacionWeb = new AbortController();
    this.modo.set(modo);
  }

  private interpretarJson(texto: string): PlacaMascota | null {
    try {
      const datos = JSON.parse(texto) as PlacaMascota;
      return datos.app === 'tm' && datos.n ? datos : null;
    } catch {
      return null;
    }
  }

  private registrarLectura(lectura: LecturaNfc) {
    this.ultimaLectura.set(lectura);
    this.modo.set('inactivo');
    this.actividad.anotar(
      'nfc',
      lectura.placa
        ? `Placa leída: ${lectura.placa.n}, dueño ${lectura.placa.d} (${lectura.placa.t})`
        : `Etiqueta ${lectura.idEtiqueta} leída, no es una placa de mascota`
    );
  }

  private terminarConExito() {
    this.mensajePendiente = null;
    this.modo.set('inactivo');
    this.exito.set(this.descripcionPendiente);
    this.actividad.anotar('nfc', this.descripcionPendiente);
  }

  private fallar(contexto: string, error: unknown) {
    // Cancelar con AbortController no es un error real
    if (error instanceof DOMException && error.name === 'AbortError') {
      return;
    }

    const detalle = error instanceof Error ? error.message : String(error);
    this.modo.set('inactivo');
    this.mensajePendiente = null;
    this.error.set(`${contexto}: ${detalle}`);
    this.actividad.anotar('nfc', `Error - ${contexto}: ${detalle}`);
  }

  private lecturaDemo() {
    this.registrarLectura({
      hora: new Date(),
      idEtiqueta: '04:A2:3B:1C:55:80:90',
      textos: ['Hola, soy Rocky (Perro). Si me encuentras, llama a Ana Pérez: 809-555-0142'],
      placa: {
        app: 'tm',
        n: 'Rocky',
        e: 'Perro',
        r: 'Beagle',
        d: 'Ana Pérez',
        t: '809-555-0142',
        v: 1
      }
    });
  }
}
