import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AppProvider, CartProvider } from "./lib/store";
import App from "./App";
import "./styles.css";
import "./cinema.css";
import { startUIE, stopUIE } from "./lib/uie";
import { startADRE, stopADRE } from "./lib/adre";
import { startPAUGE, stopPAUGE, CINEFLUX_GUIDES } from "./lib/pauge";

// Diagnóstico: observa erros e rede antes do primeiro render, sem alterar o app.
startADRE({ appName: "CINEFLUX" });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "") || "/"}>
      <AppProvider>
        <CartProvider>
          <App />
        </CartProvider>
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Camada aditiva de interatividade: observa eventos sem interceptar nada.
startUIE();

// Assistência proativa: reutiliza os eventos do UIIE e os incidentes do ADRE.
startPAUGE({
  guides: CINEFLUX_GUIDES,
  resolve: {
    page: () => window.location.pathname,
    section: () => window.location.pathname,
  },
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopPAUGE();
    stopUIE();
    stopADRE();
  });
}
