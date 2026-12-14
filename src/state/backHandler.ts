// Botón atrás gestionado en un solo sitio (App.tsx escucha
// hardwareBackPress una vez) con pila de interceptores: el último
// registrado manda (modal/letra expandida > reproductor > pestaña).
// Cada pantalla registra el suyo solo mientras está visible; si
// devuelve true, el atrás queda consumido y no se sale de la app.
// MusicScreen registra el suyo para colección/búsqueda -> inicio.

import { useEffect, useLayoutEffect, useRef } from 'react';

export type BackHandlerFn = () => boolean;

const stack: BackHandlerFn[] = [];

export const registerBackHandler = (handler: BackHandlerFn): (() => void) => {
  stack.push(handler);
  return () => {
    const index = stack.lastIndexOf(handler);
    if (index >= 0) stack.splice(index, 1);
  };
};

// Consulta la pila de arriba abajo; true si alguien consumió el atrás.
export const runBackHandlers = (): boolean => {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    try {
      if (stack[i]()) return true;
    } catch {
      // Un interceptor roto no debe bloquear el atrás del resto.
    }
  }
  return false;
};

// Registra el handler mientras `enabled`; el closure siempre es el
// del último render (refs), sin re-registrar en cada cambio de estado.
export const useBackHandler = (handler: BackHandlerFn, enabled = true): void => {
  const handlerRef = useRef(handler);
  useLayoutEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    return registerBackHandler(() => handlerRef.current());
  }, [enabled]);
};
