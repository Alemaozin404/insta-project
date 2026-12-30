import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AppProvider, CartProvider } from "./lib/store";
import { ChannelProvider } from "./lib/channel";
import App from "./App";
import { readCachedAppearance } from "./lib/appearance";
import "./styles.css";
import "./cinema.css";
import "./tiktok.css";
import "./theme.css";
import "./festive.css";
import "./sorte.css";
import { startUIE, stopUIE } from "./lib/uie";
import { startADRE, stopADRE } from "./lib/adre";
import { startPAUGE, stopPAUGE, postsallay_GUIDES } from "./lib/pauge";
import { startUMEE, stopUMEE } from "./lib/umee/engine";

// Diagnóstico: observa erros e rede antes do primeiro render, sem alterar o app.
startADRE({ appName: "postsallay" });

const root = createRoot(document.getElementById("root")!);
function renderApp() {
  root.render(
    <StrictMode>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
        <ChannelProvider>
          <AppProvider>
            <CartProvider>
              <App />
            </CartProvider>
          </AppProvider>
        </ChannelProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}

// O tema clássico tem CSS próprio (classic.css). Ele só é baixado quando está
// ativo; no tema verde padrão, o pacote inicial não o inclui.
if (readCachedAppearance() === "classic") {
  void import("./classic.css").then(renderApp, renderApp);
} else {
  renderApp();
}

// Camada aditiva de interatividade: observa eventos sem interceptar nada.
startUIE();

// Assistência proativa: reutiliza os eventos do UIIE e os incidentes do ADRE.
startUMEE();

startPAUGE({
  guides: postsallay_GUIDES,
  resolve: {
    page: () => window.location.pathname,
    section: () => window.location.pathname,
  },
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopPAUGE();
    stopUMEE();
    stopUIE();
    stopADRE();
  });
}
