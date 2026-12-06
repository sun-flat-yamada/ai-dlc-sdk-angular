import { Routes } from '@angular/router';

/**
 * Feature routes. EXTENSIBLE: append new feature routes here (above the wildcard route below);
 * do not change existing entries. Feature screens are lazy-loaded to keep the initial bundle small.
 */
export const FEATURE_ROUTES: Routes = [
  {
    path: 'network-legacy',
    loadComponent: () =>
      import('./features/legacy-network/legacy-network-page').then((m) => m.LegacyNetworkPage),
  },
];

/** Application routes (wildcard stays last so appended FEATURE_ROUTES remain reachable). */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./features/home/home-page').then((m) => m.HomePage),
  },
  ...FEATURE_ROUTES,
  { path: '**', redirectTo: '' },
];
