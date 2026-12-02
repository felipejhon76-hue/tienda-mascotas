import { Injectable, OnDestroy, signal } from '@angular/core';
import { Network, type ConnectionType } from '@capacitor/network';
import type { PluginListenerHandle } from '@capacitor/core';

/*
 * NetworkService (AP4 - Detector de red)
 *
 * Le dice a toda la app si hay internet o no, en tiempo real.
 *
 * - Network.getStatus()                      -> foto del estado ACTUAL (una sola vez, al abrir la app)
 * - Network.addListener('networkStatusChange') -> aviso cada vez que el estado CAMBIA
 *
 * Uso signals (igual que CuentaService) porque la app no usa zone.js:
 * el callback del plugin llega fuera de Angular y un signal actualiza
 * la vista sin necesidad de ChangeDetectorRef.
 */
@Injectable({
  providedIn: 'root'
})
export class NetworkService implements OnDestroy {

  // Valor inicial razonable mientras el plugin responde (evita un parpadeo "En linea" si se abre sin red)
  private readonly _enLinea = signal<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  private readonly _tipoConexion = signal<ConnectionType>('unknown');

  /** true = hay conexión, false = sin conexión (solo lectura para los componentes) */
  readonly enLinea = this._enLinea.asReadonly();

  /** 'wifi' | 'cellular' | 'none' | 'unknown' */
  readonly tipoConexion = this._tipoConexion.asReadonly();

  private listener?: PluginListenerHandle;

  constructor() {
    void this.iniciar();
  }

  private async iniciar() {
    // 1) Primero me suscribo a los cambios, para no perder ninguno mientras pido el estado actual
    this.listener = await Network.addListener('networkStatusChange', estado => {
      this.actualizar(estado.connected, estado.connectionType);
    });

    // 2) Luego leo el estado actual (por si la app abre ya sin internet)
    const estadoActual = await Network.getStatus();
    this.actualizar(estadoActual.connected, estadoActual.connectionType);
  }

  private actualizar(conectado: boolean, tipo: ConnectionType) {
    this._enLinea.set(conectado);
    this._tipoConexion.set(tipo);
  }

  ngOnDestroy() {
    // Libera el listener (buena práctica, aunque el servicio vive toda la sesión)
    void this.listener?.remove();
  }
}
