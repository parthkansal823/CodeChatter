/** The sheet that something is being printed on (paper.tsx), or null on the screen: what's drawn on it is all drawn at once, and in light colours. */
"use client";

import { createContext, useContext } from "react";

export const OnPaper = createContext<Element | null>(null);

export const useOnPaper = () => useContext(OnPaper);
