# S!Play — reglas del proyecto

App nativa de música de spo (React Native + Expo SDK 58 + react-native-tvos,
celular y TV), misma familia que H!Play.

- Expo cambia APIs cada SDK: antes de tocar una API de Expo/RN, leer la
  documentación versionada https://docs.expo.dev/versions/v58.0.0/ y los
  tipos instalados en node_modules. No responder de memoria.
- Dependencias con `npx expo install`, no npm/yarn/pnpm add a secas.
- No editar `android/` ni `ios/` a mano: se generan (CNG), se configura en
  app.json y config plugins.
- Sin expo-router ni `src/app/`: navegación propia en `src/`, como H!Play.
- Código nuevo: solo arrow functions y componentes funcionales.
- UI en español latino. Todo gratis, sin cuentas premium ni servicios de pago.
- Verificar antes de entregar: `npx tsc --noEmit`, `npx expo lint`,
  `npx expo-doctor`.
- Nada se sube a GitHub ni se compila APK sin aprobación expresa de Arturo.
