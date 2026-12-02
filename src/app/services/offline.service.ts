import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { ToastController } from '@ionic/angular';
import { Storage } from '@ionic/storage-angular';

import { CuentaService, LineaPedido } from './cuenta.service';
import { NetworkService } from './network.service';

/** Pedido confirmado SIN internet, guardado en el teléfono hasta poder enviarlo. */
export interface PedidoPendiente {
  idLocal: number;      // identificador temporal (el "real" lo asigna el sistema al sincronizar)
  creadoEn: string;     // fecha ISO en que el cliente confirmó el pedido
  direccion: string;
  lineas: LineaPedido[];
}

// Clave bajo la cual se guarda la cola en @ionic/storage
const CLAVE_PENDIENTES = 'pedidos_pendientes';

/*
 * OfflineService (AP4 - Modo offline)
 *
 * Estrategia offline-first para la compra:
 *   1. Sin internet -> el pedido se guarda en @ionic/storage (cola "pendientes").
 *   2. Con internet -> se envía directo (lo decide FinalizarPage).
 *   3. Al volver la conexión -> este servicio vacía la cola solo, sin que el
 *      usuario haga nada (sincronización automática).
 *
 * La cola sobrevive aunque el usuario cierre la app: al abrirla se lee de nuevo
 * desde el storage y, si ya hay internet, se sincroniza.
 */
@Injectable({
  providedIn: 'root'
})
export class OfflineService {

  private readonly storage = inject(Storage);
  private readonly red = inject(NetworkService);
  private readonly cuenta = inject(CuentaService);
  private readonly toastController = inject(ToastController);

  /** Pedidos esperando conexión (se muestra el contador en el menú). */
  readonly pendientes = signal<PedidoPendiente[]>([]);

  /** true mientras se está enviando la cola. */
  readonly sincronizando = signal(false);

  private readonly storageListo = signal(false);
  private readonly listo: Promise<void>;

  constructor() {
    this.listo = this.iniciarStorage();

    /*
     * SINCRONIZACIÓN AUTOMÁTICA
     * Este effect se ejecuta cuando cambia enLinea() o storageListo().
     * En cuanto hay internet y el storage ya cargó, vacía la cola.
     * (untracked: lo que pase dentro de sincronizar() no re-dispara el effect)
     */
    effect(() => {
      const hayInternet = this.red.enLinea();
      const storageListo = this.storageListo();

      if (hayInternet && storageListo) {
        untracked(() => {
          void this.sincronizar();
        });
      }
    });
  }

  private async iniciarStorage() {
    await this.storage.create();

    const guardados = await this.storage.get(CLAVE_PENDIENTES);
    this.pendientes.set(Array.isArray(guardados) ? guardados : []);

    this.storageListo.set(true);
  }

  /** Guarda un pedido en el teléfono (se usa cuando NO hay conexión). */
  async guardarPedido(direccion: string, lineas: LineaPedido[]): Promise<PedidoPendiente> {
    await this.listo;

    const pedido: PedidoPendiente = {
      idLocal: Date.now(),
      creadoEn: new Date().toISOString(),
      direccion,
      lineas: lineas.map(linea => ({ ...linea }))
    };

    this.pendientes.update(lista => [...lista, pedido]);
    await this.persistir();

    return pedido;
  }

  /**
   * Envía los pedidos pendientes en orden. Devuelve cuántos se sincronizaron.
   * Si uno falla, se detiene y deja el resto en la cola para el próximo intento.
   */
  async sincronizar(): Promise<number> {
    if (this.sincronizando() || this.pendientes().length === 0) {
      return 0;
    }

    this.sincronizando.set(true);
    let enviados = 0;

    try {
      while (this.pendientes().length > 0 && this.red.enLinea()) {
        const siguiente = this.pendientes()[0];

        await this.enviarAlServidor(siguiente);

        // Solo se quita de la cola DESPUÉS de enviarlo bien (así no se pierde nada)
        this.pendientes.update(lista => lista.slice(1));
        await this.persistir();
        enviados++;
      }
    } catch {
      // Falló el envío: el pedido sigue en la cola y se reintenta en la próxima reconexión
    } finally {
      this.sincronizando.set(false);
    }

    if (enviados > 0) {
      await this.avisarSincronizacion(enviados);
    }

    return enviados;
  }

  /*
   * Aquí iría la llamada real al backend (HttpClient.post). Como la app aún no
   * tiene servidor, se simula con una espera y se registra el pedido en
   * CuentaService para que aparezca en "Mis pedidos".
   */
  private async enviarAlServidor(pedido: PedidoPendiente): Promise<void> {
    await new Promise(resolver => setTimeout(resolver, 800));

    if (!this.red.enLinea()) {
      throw new Error('Se perdió la conexión durante el envío');
    }

    this.cuenta.registrarPedido(
      pedido.direccion,
      pedido.lineas,
      new Date(pedido.creadoEn)
    );
  }

  private async persistir() {
    await this.storage.set(CLAVE_PENDIENTES, this.pendientes());
  }

  private async avisarSincronizacion(cantidad: number) {
    const toast = await this.toastController.create({
      message: cantidad === 1
        ? 'Conexión recuperada: tu pedido se sincronizó correctamente.'
        : `Conexión recuperada: se sincronizaron ${cantidad} pedidos.`,
      duration: 4000,
      position: 'top',
      color: 'success'
    });

    await toast.present();
  }
}
