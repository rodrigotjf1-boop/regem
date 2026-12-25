/**
 * "000001 (tributação integral)": o número na fonte de código, o nome dele em texto comum. "Em branco", "escolher" e "fica igual" não são
 * código. Com o nome também na fonte de código, ele saía uma palavra por linha no celular.
 */
export function CodigoEscrito({ texto }: { texto: string }) {
  const [, codigo = '', nome = texto] = /^(\d[\d.]*)(.*)$/.exec(texto) ?? [];
  return (
    <>
      {codigo && <span className="font-mono">{codigo}</span>}
      {nome}
    </>
  );
}
