
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/design-system.css';
import './styles/discovery-v2.css';
import './styles/app-layout.css';
import './styles/interaction-polish.css';
import "./styles/ui-review/discovery.css";
import "./styles/ui-review/reader.css";
import "./styles/ui-review/studio.css";
import "./styles/ui-review/policy.css";
import "./styles/ui-review/studio-next.css";
import "./styles/ui-review/reader-next.css";
import "./styles/ui-review/discovery-next.css";
import "./styles/ui-review/discovery-b03.css";
import "./styles/ui-review/reader-b03.css";
import "./styles/ui-review/studio-b03.css";
import "./styles/ui-review/support-b03.css";
import "./styles/ui-review/support-b04.css";
import "./styles/ui-review/studio-b04.css";
import "./styles/ui-review/reader-b04.css";
import "./styles/ui-review/discovery-b04.css";
import "./styles/ui-review/auth-b05.css";
import "./styles/ui-review/studio-b05.css";
import "./styles/ui-review/reader-b05.css";
import "./styles/ui-review/discovery-b05.css";
import "./styles/ui-review/library-b06.css";
import "./styles/ui-review/studio-b06.css";
import "./styles/ui-review/reader-b06.css";
import "./styles/ui-review/discovery-b06.css";
import "./styles/ui-review/library-b07.css";
import "./styles/ui-review/studio-b07.css";
import "./styles/ui-review/reader-b07.css";
import "./styles/ui-review/discovery-b07.css";
import "./styles/ui-review/library-b08.css";
import "./styles/ui-review/studio-b08.css";
import "./styles/ui-review/reader-b08.css";
import "./styles/ui-review/discovery-b08.css";
import "./styles/ui-review/auth-b09.css";
import "./styles/ui-review/studio-b09.css";
import "./styles/ui-review/reader-b09.css";
import "./styles/ui-review/discovery-b09.css";
import "./styles/ui-review/footer-b10.css";
import "./styles/ui-review/studio-b10.css";
import "./styles/ui-review/reader-b10.css";
import "./styles/ui-review/discovery-b10.css";
import "./styles/ui-review/support-b11.css";
import "./styles/ui-review/studio-b11.css";
import "./styles/ui-review/reader-b11.css";
import "./styles/ui-review/discovery-b11.css";
import "./styles/ui-review/support-b12.css";
import "./styles/ui-review/studio-b12.css";
import "./styles/ui-review/reader-b12.css";
import "./styles/ui-review/discovery-b12.css";
import "./styles/ui-review/studio-b13.css";
import "./styles/ui-review/reader-b13.css";
import "./styles/ui-review/discovery-b13.css";
import "./styles/ui-review/contact-b14.css";
import "./styles/ui-review/studio-b14.css";
import "./styles/ui-review/reader-b14.css";
import "./styles/ui-review/discovery-b14.css";
import "./styles/ui-review/library-b15.css";
import "./styles/ui-review/studio-b15.css";
import "./styles/ui-review/reader-b15.css";
import "./styles/ui-review/discovery-b15.css";
import "./styles/ui-review/library-b16.css";
import "./styles/ui-review/studio-b16.css";
import "./styles/ui-review/reader-b16.css";
import "./styles/ui-review/discovery-b16.css";
import "./styles/ui-review/notifications-b17.css";
import "./styles/ui-review/studio-b17.css";
import "./styles/ui-review/discovery-b17.css";
import "./styles/ui-review/notifications-b18.css";
import "./styles/ui-review/studio-b18.css";
import "./styles/ui-review/reader-b18.css";
import "./styles/ui-review/discovery-b18.css";
import "./styles/ui-review/report-b19.css";
import "./styles/ui-review/studio-b19.css";
import "./styles/ui-review/reader-b19.css";
import "./styles/ui-review/discovery-b19.css";
import "./styles/ui-review/studio-b20.css";
import "./styles/ui-review/discovery-b20.css";
import "./styles/ui-review/studio-b21.css";
import "./styles/ui-review/discovery-b21.css";
import "./styles/ui-review/studio-b22.css";
import "./styles/ui-review/reader-b22.css";
import "./styles/ui-review/discovery-b22.css";
import "./styles/ui-review/studio-b23.css";
import "./styles/ui-review/reader-b23.css";
import "./styles/ui-review/discovery-b23.css";
import "./styles/ui-review/studio-b24.css";
import "./styles/ui-review/reader-b24.css";
import "./styles/ui-review/discovery-b24.css";
import "./styles/ui-review/reader-b25.css";
import "./styles/ui-review/discovery-b25.css";
import "./styles/ui-review/reader-b26.css";
import "./styles/ui-review/discovery-b26.css";
import "./styles/ui-review/studio-b27.css";
import "./styles/ui-review/reader-b27.css";
import "./styles/ui-review/discovery-b27.css";
import "./styles/ui-review/studio-b28.css";
import "./styles/ui-review/discovery-b28.css";
import "./styles/ui-review/support-b21.css";
import { installNavigation, isNavigationLocked } from './utils/navigation';
import { installPageLoadRecovery } from './utils/pageLoadRecovery';
import { PageErrorBoundary } from './components/RouteSurface';
import { installReliabilityDiagnostics } from './utils/reliabilityDiagnostics';
installNavigation();
installPageLoadRecovery(isNavigationLocked);
installReliabilityDiagnostics();
import { ThemeProvider } from './contexts/ThemeContext';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const appContent = (
  <React.StrictMode>
    <PageErrorBoundary route="application" global><ThemeProvider>
      <App />
    </ThemeProvider></PageErrorBoundary>
  </React.StrictMode>
);

ReactDOM.createRoot(rootElement).render(appContent);
