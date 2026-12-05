import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { TooltipProvider } from "./components/ui/misc.tsx";
import "./i18n/index.ts";
import { App } from "./App.tsx";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <App />
    <Toaster position="bottom-right" theme="dark" richColors closeButton />
  </TooltipProvider>,
);
