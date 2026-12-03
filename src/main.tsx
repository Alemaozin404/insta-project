import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AppProvider, CartProvider } from "./lib/store";
import App from "./App";
import "./styles.css";
import "./cinema.css";
import { startUIE, stopUIE } from "./lib/uie";
import { startADRE, stopADRE } from "./lib/adre";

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

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopUIE();
    stopADRE();
  });
}
