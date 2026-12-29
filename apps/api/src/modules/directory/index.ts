// The directory's public entry point (D-062, T1.3a): the admins' lists and the person page. It only reads, and
// sits above every module it reads through, so none of them depends on another for a list.
export { directoryModule } from './routes.ts';
