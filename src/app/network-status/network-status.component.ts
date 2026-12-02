import { Component, inject } from '@angular/core';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { wifiOutline, cloudOfflineOutline } from 'ionicons/icons';

import { NetworkService } from '../services/network.service';

/*
 * Indicador flotante "En linea" / "Sin conexion" (AP4 - Detector de red).
 * Se coloca una sola vez en app.component.html y aparece en todas las pantallas.
 * Se actualiza solo porque lee el signal enLinea() del NetworkService.
 */
@Component({
  selector: 'app-network-status',
  standalone: true,
  imports: [IonIcon],
  template: `
    <div
      class="estado-red"
      [class.sin-conexion]="!red.enLinea()"
      role="status"
      aria-live="polite">

      <ion-icon
        [name]="red.enLinea() ? 'wifi-outline' : 'cloud-offline-outline'">
      </ion-icon>

      <span>{{ red.enLinea() ? 'En linea' : 'Sin conexion' }}</span>

    </div>
  `,
  styles: [`
    .estado-red {
      position: fixed;
      left: 50%;
      bottom: calc(14px + env(safe-area-inset-bottom));
      transform: translateX(-50%);
      z-index: 20000;

      display: flex;
      align-items: center;
      gap: 6px;
      padding: 7px 16px;

      border-radius: 999px;
      background: #198754;
      color: #ffffff;
      font-size: 13px;
      font-weight: bold;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
      pointer-events: none;
      transition: background 0.25s ease;
    }

    .estado-red.sin-conexion {
      background: #b3261e;
    }

    .estado-red ion-icon {
      font-size: 16px;
    }
  `]
})
export class NetworkStatusComponent {

  protected readonly red = inject(NetworkService);

  constructor() {
    addIcons({ wifiOutline, cloudOfflineOutline });
  }
}
