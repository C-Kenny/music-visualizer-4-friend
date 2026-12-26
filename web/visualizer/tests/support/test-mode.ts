// Pretend time instead of the real clock. Import this before anything from
// src/core: the frame clock reads the setting once, when it is made.
import { environment } from '../../src/processing/java';
environment.set('MV_FIXED_FPS', '60');
