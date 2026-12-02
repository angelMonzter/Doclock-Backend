import { AsyncLocalStorage } from 'node:async_hooks';

const contexto = new AsyncLocalStorage();

export const conDiagnosticoPapelera = (datos, callback) =>
    contexto.run({ ...contexto.getStore(), ...datos }, callback);

export const senalPapelera = () => contexto.getStore()?.signal;

// Lista explícita: nunca serializar clientes, credenciales, cabeceras ni errores completos.
export function diagnosticoPapelera(etapa, datos = {}, error) {
    const { signal, ...identidad } = contexto.getStore() ?? {};
    const registro = {
        fecha: new Date().toISOString(),
        ...identidad,
        etapa,
        ...datos,
        ...(error
            ? {
                  codigo: error.code || error.name,
                  mensaje: String(error.message || 'Error sin detalle').slice(
                      0,
                      2000,
                  ),
                  requestId: error.$metadata?.requestId,
                  httpStatus: error.$metadata?.httpStatusCode,
                  intentosSDK: error.$metadata?.attempts,
                  commitIncierto: Boolean(error.commitUncertain),
              }
            : {}),
    };
    (error ? console.error : console.info)(
        '[papelera]',
        JSON.stringify(registro),
    );
}
