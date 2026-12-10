import { startApp } from './helpers';
import { accountSuite } from './accounts.suite';

accountSuite('memory store', (over, clock) => startApp(over, clock));
