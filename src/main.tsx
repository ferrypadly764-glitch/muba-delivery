import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import 'leaflet/dist/leaflet.css';
import App from './App.tsx';
import {FirestoreErrorBoundary} from './components/FirestoreErrorBoundary.tsx';
import {FirebaseProvider} from './contexts/FirebaseContext.tsx';
import './index.css';

// Register MUBA.JEK PWA Service Worker for Android & iPhone home screen installation
registerSW({immediate: true});

createRoot(document.getElementById('root')!).render(
  <FirestoreErrorBoundary>
    <FirebaseProvider>
      <App />
    </FirebaseProvider>
  </FirestoreErrorBoundary>
);
