import { storefront } from '../../_shared/storefront/handle';
import { store } from './store';

export const app = storefront(store);
