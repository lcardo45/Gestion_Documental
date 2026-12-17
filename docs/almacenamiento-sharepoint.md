# Archivos de la plataforma en SharePoint (para TI)

La plataforma Encargo a Terceros guarda hoy sus archivos (documentos de vehículos, propietarios y conductores, soportes de mantenimiento, plantillas y PDF viejos de Validiti) en Supabase Storage. Ese almacenamiento superó el límite del plan (1,2 GB de 1 GB). La idea es moverlos a una biblioteca de SharePoint de Opperar, con acceso por Microsoft Graph y solo de aplicación (client credentials).

El código ya está desplegado y **apagado**. Mientras falten las variables de este documento, todo sigue funcionando con Supabase.

## 1. Qué debe crear TI

1. **Sitio privado y dedicado** de SharePoint, por ejemplo `https://opperar.sharepoint.com/sites/EncargoTerceros-Archivos`:
   - Sin miembros, o solo los administradores de TI que lo necesiten. Los usuarios de la plataforma **no** entran al sitio: la app decide quién ve qué (sesión, alcance por negocio, perfil SST solo lectura).
   - Uso compartido externo desactivado en el sitio. La app nunca crea enlaces de compartir.
2. **Biblioteca de documentos**, por ejemplo `Archivos plataforma`. Sirve también la predeterminada (`Documentos`). Las carpetas (`<id del vehículo/persona>/`, `plantillas/`, `mantenimientos/<id>/`) las crea la app.
3. **Registro de app en Entra ID**. Puede ser el mismo del buzón de correo (`MS_CLIENT_ID`), o uno aparte (ver variables opcionales):
   - Permiso de **aplicación** de Microsoft Graph: **`Sites.Selected`**, con **consentimiento de administrador**. No se necesita `Sites.ReadWrite.All` ni `Files.ReadWrite.All`.
   - Si se reutiliza el registro del correo, conserva su `Mail.Send` y solo se le agrega `Sites.Selected`.
4. **Concesión del sitio a la app** (sin esto, `Sites.Selected` no da acceso a nada). La hace un administrador global o de SharePoint:
   - Con Graph (Graph Explorer, con `Sites.FullControl.All` delegado):
     ```http
     GET https://graph.microsoft.com/v1.0/sites/opperar.sharepoint.com:/sites/EncargoTerceros-Archivos
     # -> "id": "opperar.sharepoint.com,<guid>,<guid>"   (es el SHAREPOINT_SITE_ID)

     POST https://graph.microsoft.com/v1.0/sites/{SHAREPOINT_SITE_ID}/permissions
     Content-Type: application/json

     { "roles": ["write"],
       "grantedToIdentities": [{ "application": { "id": "<client id de la app>", "displayName": "Encargo a Terceros" } }] }
     ```
   - O con PnP PowerShell:
     ```powershell
     Grant-PnPAzureADAppSitePermission -AppId "<client id>" -DisplayName "Encargo a Terceros" `
       -Site "https://opperar.sharepoint.com/sites/EncargoTerceros-Archivos" -Permissions Write
     ```
5. **Id de la biblioteca** (`SHAREPOINT_DRIVE_ID`):
   ```http
   GET https://graph.microsoft.com/v1.0/sites/{SHAREPOINT_SITE_ID}/drives?$select=id,name
   ```

> **Borrado definitivo (Ley 1581).** La supresión de titulares y la eliminación de documentos usan `permanentDelete`: el archivo **no** pasa por la papelera, que lo guardaría hasta 93 días. Microsoft documenta esa API con `Files.ReadWrite.All` o `Sites.ReadWrite.All`, y no menciona `Sites.Selected`. Con `Sites.Selected` y rol `write` debería funcionar, porque el rol incluye borrar elementos. **Hay que probarlo** con el paso 3 de la sección 3. Si Graph responde 403, se sube la concesión **del mismo sitio** a `fullcontrol` (`"roles": ["fullcontrol"]`). Sigue limitada a ese sitio y no hace falta ningún permiso de todo el tenant. Las plantillas y los soportes de mantenimiento que se reemplazan sí van a la papelera, porque no tienen datos personales.

## 2. Variables que TI entrega (Vercel → Settings → Environment Variables)

Se entregan por canal seguro, nunca por correo ni en el repositorio.

| Variable | Valor |
|---|---|
| `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` | Ya existen (correo). Si la app es la misma, no cambian. |
| `SHAREPOINT_SITE_ID` | `opperar.sharepoint.com,<guid>,<guid>` |
| `SHAREPOINT_DRIVE_ID` | Id de la biblioteca (`b!...`) |
| `SHAREPOINT_HOST` | `opperar.sharepoint.com` (limita la CSP del navegador a ese host) |
| `SHAREPOINT_CLIENT_ID`, `SHAREPOINT_CLIENT_SECRET` (`SHAREPOINT_TENANT_ID`) | Solo si se usa un registro de app aparte para SharePoint |
| `ALMACENAMIENTO` | `sharepoint`. **Es el interruptor**: se pone al final, cuando lo demás esté probado |

Si el secreto vence, Graph falla con 401. Conviene anotar en el calendario la fecha de vencimiento del secreto.

## 3. Encender y migrar

1. Cargar las variables **sin** `ALMACENAMIENTO`, y probar desde un equipo con `.env.local` (no imprime secretos ni escribe nada):
   ```
   node scripts/migrar-almacenamiento-sharepoint.mjs --simular
   ```
   Muestra cuántos archivos hay por copiar y cuánto pesan. Si la conexión a SharePoint falla, lo dice.
2. Poner `ALMACENAMIENTO=sharepoint` y **volver a desplegar** (la CSP se arma al compilar). Desde ese momento los archivos nuevos van a SharePoint y los viejos se siguen leyendo de Supabase.
3. Probar en producción con un registro de prueba:
   - subir un documento grande (más de 5 MB);
   - verlo como administrador y como perfil SST (visor sin descarga);
   - descargarlo;
   - eliminarlo y confirmar que **no** quedó en la papelera del sitio (prueba de `permanentDelete`).
4. Migrar lo viejo (copia, verifica el tamaño y solo después cambia la referencia en la base; se puede repetir sin problema):
   ```
   node scripts/migrar-almacenamiento-sharepoint.mjs --limite=50     # primera tanda de prueba
   node scripts/migrar-almacenamiento-sharepoint.mjs                 # el resto
   ```
   Incluye documentos, soportes de mantenimiento, PDF V1 de Validiti y plantillas.
5. Revisar en la plataforma algunos documentos migrados. Cuando todo esté bien, liberar Supabase:
   ```
   node scripts/migrar-almacenamiento-sharepoint.mjs --borrar-origen
   ```
   Solo borra de Supabase lo que está verificado en SharePoint con el mismo tamaño.

## 4. Vuelta atrás

- **Antes de `--borrar-origen`:** quitar `ALMACENAMIENTO` (o ponerlo en `supabase`) y volver a desplegar. Los archivos nuevos vuelven a Supabase. Lo que ya quedó en SharePoint se sigue leyendo de allá mientras las variables de SharePoint estén puestas, así que **no se deben quitar**. Las referencias migradas (`sharepoint:...`) siguen funcionando.
- **Después de `--borrar-origen`:** los archivos solo están en SharePoint. Volver a Supabase exige copiarlos de regreso, porque el script no lo hace. Además, Supabase gratuito no tiene espacio para todos.
- En la base, cada archivo dice dónde está: `url_archivo` / `soporte_ruta` / `validiti_pdf_ruta` / `pdf_ruta` / `ruta` de plantillas con prefijo `sharepoint:` están en SharePoint. Los demás siguen en Supabase.

## 5. Seguridad (resumen)

- `Sites.Selected`: la app solo entra a ese sitio.
- La app no crea enlaces de compartir (ni anónimos ni de la organización).
- **Ver y descargar:** el archivo pasa por el servidor de la plataforma como flujo, después de verificar la sesión y el alcance en cada apertura. El navegador nunca recibe la URL pre-autenticada de SharePoint, que dura alrededor de 1 hora y no se puede revocar.
- **Subir:** el navegador sube directo a una sesión de carga de Graph (`createUploadSession`, `conflictBehavior=fail`). La URL de esa sesión sirve para un solo archivo, vence sola y no da acceso a nada más. Al confirmar, el servidor revisa el tamaño (máximo 50 MB) y el formato. Si no sirven, borra el archivo de forma definitiva.
- **Retención:** hoy ninguna regla de retención borra archivos. Si se agrega alguna, debe usar el borrado definitivo (`lib/retencion.js`).
