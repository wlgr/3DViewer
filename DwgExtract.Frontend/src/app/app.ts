import { Component } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink],
  template: `
    <header class="app-header">
      <a class="app-brand" routerLink="/">DWG a 3D</a>
    </header>
    <main class="app-main">
      <router-outlet />
    </main>
  `,
})
export class App {}
