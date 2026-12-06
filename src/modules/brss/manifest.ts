import { defineModule } from '@/core/modules/contract';
import { ENTITIES, orderEntity } from './entities';
import { StubPage } from './pages/stub';
import { P, permissions } from './permissions';
import { seedDemoData } from './seed';

export const brssModule = defineModule({
  key: 'brss',
  name: 'Big Red Shipping & Storage',
  version: '2.0.0',
  status: 'in_development',
  description: 'Orders, appointments, items and the crew app for Big Red Shipping & Storage.',
  plannedScope: [],
  permissions,
  entities: ENTITIES,
  portals: { staff: { nav: [{ label: 'Home', path: '' }], routes: [{ path: '', title: 'Home', permission: P.crewUse, component: StubPage }] } },
  widgets: [],
  workItem: { label: 'Orders', entityKey: orderEntity.key },
  seedDemoData,
});
