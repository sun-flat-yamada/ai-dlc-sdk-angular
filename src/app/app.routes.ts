import { Routes } from '@angular/router';

/** Core routes (immutable). */
export const CORE_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./features/home/home-page').then((m) => m.HomePage),
  },
];

/**
 * Feature routes. EXTENSIBLE: append new feature routes here; do not change existing entries.
 * Feature screens are lazy-loaded to keep the initial bundle small on the device.
 */
export const FEATURE_ROUTES: Routes = [
  {
    path: 'network-legacy',
    loadComponent: () =>
      import('./features/legacy-network/legacy-network-page').then((m) => m.LegacyNetworkPage),
  },
];

/** Application routes: wildcard fallback always stays last after FEATURE_ROUTES. */
export const routes: Routes = [...CORE_ROUTES, ...FEATURE_ROUTES, { path: '**', redirectTo: '' }];
