import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "./context/ThemeContext";
import { BalanceVisibilityProvider } from "./components/ui/TradingModeControl";
import { CommandPaletteProvider } from "./components/ui/CommandPalette";
import App from "./App";
import "./style.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <ThemeProvider>
        <BalanceVisibilityProvider>
          <CommandPaletteProvider>
            <App />
          </CommandPaletteProvider>
        </BalanceVisibilityProvider>
      </ThemeProvider>
    </BrowserRouter>
  </QueryClientProvider>,
);