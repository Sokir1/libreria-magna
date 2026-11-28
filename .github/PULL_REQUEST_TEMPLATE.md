## Qué cambia

<!-- Describe el cambio y el problema que resuelve. Si cierra un issue, enlázalo. -->

## Tipo de cambio

- [ ] Corrección de error
- [ ] Nueva funcionalidad
- [ ] Refactorización
- [ ] Documentación
- [ ] CI/CD o herramientas

## Cómo se probó

<!-- Indica comandos, escenarios y datos ficticios utilizados. Si algo no se pudo probar, explica por qué. -->

```powershell
cd backend
npm test
npm run lint
```

## Checklist

- [ ] `npm test` pasa.
- [ ] `npm run lint` pasa sin errores.
- [ ] Actualicé la documentación afectada y, si corresponde, agregué el cambio bajo `[Unreleased]` en `CHANGELOG.md`.
- [ ] El proyecto sigue arrancando con `npm start`.
- [ ] No incluí secretos, credenciales, archivos `.env` ni datos personales reales.
- [ ] Si el cambio afecta la seguridad, lo informé por el canal privado y no publiqué detalles explotables.
