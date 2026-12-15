import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { routes } from './app.routes';

describe('Rutas de conectividad', () => {
  for (const path of ['bluetooth', 'conectar']) {
    it('permite abrir /' + path + ' sin redirigir al inicio', async () => {
      TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/' + path);
      expect(router.url).toBe('/' + path);
      expect(router.routerState.snapshot.root.firstChild?.component).toBeTruthy();
    });
  }
});
