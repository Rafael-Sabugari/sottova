import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MainWindow } from "./components/MainWindow";
import { Overlay } from "./components/Overlay";
import "./styles/globals.css";

// A mesma página serve as duas janelas; o overlay abre com ?janela=overlay.
const isOverlay = new URLSearchParams(window.location.search).get("janela") === "overlay";
document.body.classList.toggle("is-overlay", isOverlay);

// Tema claro/escuro segue o sistema.
const dark = window.matchMedia?.("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.classList.toggle("dark", Boolean(dark?.matches));
applyTheme();
dark?.addEventListener?.("change", applyTheme);

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isOverlay ? <Overlay /> : <MainWindow />}</StrictMode>,
);
