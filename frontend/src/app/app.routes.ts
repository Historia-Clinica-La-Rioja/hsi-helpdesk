import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AuthService } from '../core/services/auth.service';

const SUPPORT_ROLES = new Set(['agent', 'owner', 'admin']);

const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isLoggedIn() ? true : router.createUrlTree([auth.getLoginRoute()]);
};

const loginGuard: CanActivateFn = route => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (route.queryParamMap.has('token')) {
    return true;
  }
  if (!auth.isLoggedIn()) {
    return true;
  }
  const role = (auth.currentUser()?.role || '').toLowerCase();
  return role === 'owner'
    ? router.createUrlTree(['/owner/dashboard'])
    : router.createUrlTree(['/home/tickets']);
};

const supportRoleGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const role = (auth.currentUser()?.role || '').toLowerCase();
  return SUPPORT_ROLES.has(role) ? true : router.createUrlTree(['/home/tickets']);
};

const userRoleGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const role = (auth.currentUser()?.role || '').toLowerCase();
  return role === 'user' ? true : router.createUrlTree(['/home/tickets']);
};

const ownerRoleGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isLoggedIn()) {
    return router.createUrlTree(['/login/admin']);
  }
  const role = (auth.currentUser()?.role || '').toLowerCase();
  return role === 'owner' ? true : router.createUrlTree(['/home/tickets']);
};

export const routes: Routes = [
  {
    path: 'login/user',
    canActivate: [loginGuard],
    loadComponent: () =>
      import('../features/auth/user/login-user.component').then(m => m.LoginUserComponent)
  },
  {
    path: 'login/admin',
    canActivate: [loginGuard],
    loadComponent: () =>
      import('../features/auth/admin/login-admin.component').then(m => m.LoginAdminComponent)
  },
  {
    path: 'login',
    redirectTo: 'login/user',
    pathMatch: 'full'
  },
  {
    path: 'sso-redirect',
    loadComponent: () =>
      import('../features/auth/sso-redirect/sso-redirect').then(m => m.SsoRedirectComponent)
  },
  {
    path: 'owner',
    canActivate: [ownerRoleGuard],
    loadComponent: () =>
      import('../features/owner/owner-layout.component').then(m => m.OwnerLayoutComponent),
    children: [
      {
        path: 'dashboard',
        loadComponent: () =>
          import('../features/owner/pages/owner-dashboard/owner-dashboard.component').then(
            m => m.OwnerDashboardComponent
          )
      },
      {
        path: 'tickets',
        loadComponent: () =>
          import('../features/owner/pages/owner-tickets/owner-tickets.component').then(
            m => m.OwnerTicketsComponent
          )
      },
      {
        path: 'transfers',
        loadComponent: () =>
          import('../features/owner/pages/owner-transfers/owner-transfers.component').then(
            m => m.OwnerTransfersComponent
          )
      },
      {
        path: 'agents',
        loadComponent: () =>
          import('../features/owner/pages/owner-agents/owner-agents.component').then(
            m => m.OwnerAgentsComponent
          )
      },
      {
        path: 'shifts',
        loadComponent: () =>
          import('../features/owner/pages/owner-shifts/owner-shifts.component').then(
            m => m.OwnerShiftsComponent
          )
      },
      {
        path: 'users',
        loadComponent: () =>
          import('../features/owner/pages/owner-users/owner-users.component').then(
            m => m.OwnerUsersComponent
          )
      },
      {
        path: 'statistics',
        loadComponent: () =>
          import('../features/owner/pages/owner-statistics/owner-statistics.component').then(
            m => m.OwnerStatisticsComponent
          )
      },
      {
        path: 'performance',
        loadComponent: () =>
          import('../features/owner/pages/owner-performance/owner-performance.component').then(
            m => m.OwnerPerformanceComponent
          )
      },
      {
        path: '',
        redirectTo: 'dashboard',
        pathMatch: 'full'
      }
    ]
  },
  {
    path: 'home',
    canActivate: [authGuard],
    loadComponent: () => import('../features/home/home.component').then(m => m.HomeComponent),
    children: [
      {
        path: 'about',
        canActivate: [userRoleGuard],
        loadComponent: () =>
          import('../features/home/components/about/about.component').then(m => m.AboutComponent)
      },
      {
        path: 'tickets',
        loadComponent: () =>
          import('../features/home/components/tickets-tab/tickets-tab.component').then(
            m => m.TicketsTabComponent
          )
      },
      {
        path: 'training',
        canActivate: [userRoleGuard],
        loadComponent: () =>
          import('../features/home/components/training/training.component').then(
            m => m.TrainingComponent
          )
      },
      {
        path: 'knowledge-base',
        canActivate: [supportRoleGuard],
        loadComponent: () =>
          import('../features/home/components/knowledge-base/knowledge-base.component').then(
            m => m.KnowledgeBaseComponent
          )
      },
      {
        path: 'shifts',
        canActivate: [supportRoleGuard],
        data: { readOnly: true },
        loadComponent: () =>
          import('../features/owner/pages/owner-shifts/owner-shifts.component').then(
            m => m.OwnerShiftsComponent
          )
      },
      {
        path: '',
        redirectTo: 'tickets',
        pathMatch: 'full'
      }
    ]
  },
  {
    path: '',
    redirectTo: 'login/user',
    pathMatch: 'full'
  },
  {
    path: '**',
    redirectTo: 'login/user'
  }
];