import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AppProvider, CartProvider } from "./lib/store";
import { ChannelProvider } from "./lib/channel";
import App from "./App";
import "./styles.css";
import "./cinema.css";
import "./tiktok.css";
import { startUIE, stopUIE } from "./lib/uie";
import { startADRE, stopADRE } from "./lib/adre";
import { startPAUGE, stopPAUGE, postsallay_GUIDES } from "./lib/pauge";
import { startUMEE, stopUMEE } from "./lib/umee";

// Diagnóstico: observa erros e rede antes do primeiro render, sem alterar o app.
startADRE({ appName: "postsallay" });

createRoot(document.getElementById("root")!).render(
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
