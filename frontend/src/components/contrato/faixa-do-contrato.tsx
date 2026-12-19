// A FAIXA DA GAVETA DO CONTRATO (as `banner` do protótipo: info, aviso, ok e crítico), com o título em negrito e o texto
// embaixo. A cor nunca vem sozinha: o título diz o que é (o leitor de tela lê o `role="status"`).

const COR = {
  ok: 'border-ok bg-ok/10',
  aviso: 'border-warn bg-warn/10',
  critico: 'border-destructive bg-destructive/10',
  info: 'border-info bg-info/10',
} as const;

export function FaixaDoContrato({ tom, titulo, children }: { tom: keyof typeof COR; titulo: string; children?: React.ReactNode }) {
  return (
    <div className={`rounded-md border-l-4 px-3 py-2 text-sm ${COR[tom]}`} role="status">
      <b className="block">{titulo}</b>
      {children}
    </div>
  );
}
