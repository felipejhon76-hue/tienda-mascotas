import {
  ChangeDetectorRef,
  Component,
  NgZone,
  OnDestroy
} from '@angular/core';

import { CommonModule } from '@angular/common';
import {
  IonButton,
  IonSpinner
} from '@ionic/angular';

import {
  PluginListenerHandle
} from '@capacitor/core';

import { Motion } from '@capacitor/motion';

@Component({
  selector: 'app-acelerometro',
  standalone: true,
  imports: [
    CommonModule,
    IonButton,
    IonSpinner
  ],
  templateUrl: './acelerometro.component.html',
  styleUrls: ['./acelerometro.component.scss']
})
export class AcelerometroComponent implements OnDestroy {

  ejeX: number | null = null;
  ejeY: number | null = null;
  ejeZ: number | null = null;

  activo = false;
  iniciando = false;
  lecturas = 0;
  mensaje = 'Presiona Iniciar sensor para comenzar.';
  error = '';

  private listener: PluginListenerHandle | null = null;
  private solicitud = 0;
  private destruido = false;

  constructor(
    private zone: NgZone,
    private cdr: ChangeDetectorRef
  ) {}

  private actualizar(): void {
    if (this.destruido) return;

    this.zone.run(() => {
      this.cdr.detectChanges();
    });
  }

  async iniciar(): Promise<void> {

    if (this.activo || this.iniciando) return;

    const solicitudActual = ++this.solicitud;

    this.iniciando = true;
    this.error = '';
    this.lecturas = 0;
    this.mensaje = 'Iniciando sensor de movimiento...';

    this.actualizar();

    try {

      const nuevoListener = await Motion.addListener(
        'accel',
        (evento) => {

          this.zone.run(() => {

            if (
              this.destruido ||
              solicitudActual !== this.solicitud
            ) {
              return;
            }

            const aceleracion =
              evento.accelerationIncludingGravity ??
              evento.acceleration;

            if (!aceleracion) return;

            if (
              aceleracion.x === null ||
              aceleracion.y === null ||
              aceleracion.z === null
            ) {
              return;
            }

            this.ejeX = aceleracion.x;
            this.ejeY = aceleracion.y;
            this.ejeZ = aceleracion.z;

            this.lecturas++;
            this.mensaje = 'Recibiendo datos del acelerómetro.';

            this.actualizar();

          });

        }
      );

      if (
        this.destruido ||
        solicitudActual !== this.solicitud
      ) {
        await nuevoListener.remove();
        return;
      }

      this.listener = nuevoListener;
      this.activo = true;
      this.mensaje = 'Sensor iniciado. Mueve el dispositivo.';

    } catch (error) {

      console.error('Error de acelerómetro:', error);

      if (!this.destruido) {
        this.error =
          'No se pudo iniciar el sensor de movimiento.';
        this.mensaje = 'Sensor no disponible.';
      }

    } finally {

      this.iniciando = false;
      this.actualizar();

    }
  }

  async detener(): Promise<void> {

    ++this.solicitud;

    const listenerActual = this.listener;
    this.listener = null;
    this.activo = false;

    if (listenerActual) {
      try {
        await listenerActual.remove();
      } catch (error) {
        console.error('Error al detener acelerómetro:', error);
        if (!this.destruido) {
          this.error = 'No se pudo detener el sensor correctamente.';
        }
      }
    }

    if (!this.destruido) {
      this.mensaje = 'Sensor detenido.';
      this.actualizar();
    }
  }

  ngOnDestroy(): void {
    this.destruido = true;
    void this.detener();
  }
}
