import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: 'Subir dibujo · DWG a 3D',
    loadComponent: () => import('./features/upload/upload-page').then((m) => m.UploadPage),
  },
  {
    path: 'drawings/:id/assign',
    title: 'Asignar figuras · DWG a 3D',
    loadComponent: () => import('./features/assign/assign-page').then((m) => m.AssignPage),
  },
  {
    path: 'drawings/:id/view',
    title: 'Vista 3D · DWG a 3D',
    loadComponent: () => import('./features/viewer-3d/viewer-page').then((m) => m.ViewerPage),
  },
  { path: '**', redirectTo: '' },
];
