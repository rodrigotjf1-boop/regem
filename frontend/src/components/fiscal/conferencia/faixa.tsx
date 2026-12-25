import { cn } from '@/lib/utils';

const COR = {
  critico: 'border-destructive bg-destructive/10',
  aviso: 'border-warn bg-warn/10',
  info: 'border-info bg-info/10',
  ok: 'border-ok bg-ok/10',
  marca: 'border-primary bg-primary/10',
  neutro: 'border-input bg-secondary',
} as const;
export type TomDaFaixa = keyof typeof COR;

/** A faixa colorida da conferência: o título, a frase e o que vier junto. Com `id`, ela recebe o foco quando o botão que abriu some. */
export function Faixa({ tom, titulo, texto, id, alerta = false, children }: {
  tom: TomDaFaixa;
  titulo?: string;
  texto?: string;
  id?: string;
  /** Erro: o leitor de tela lê na hora. */
  alerta?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div id={id} tabIndex={id ? -1 : undefined} role={alerta ? 'alert' : undefined} className={cn('rounded-md border-l-4 p-3 text-sm outline-none', COR[tom])}>
      {titulo && <b className="block break-words">{titulo}</b>}
      {texto && <span className="block break-words">{texto}</span>}
      {children}
    </div>
  );
}
