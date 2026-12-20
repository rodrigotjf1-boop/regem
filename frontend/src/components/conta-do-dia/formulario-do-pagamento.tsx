'use client';

import { useState } from 'react';
import { Dado, Faixa, Secao } from '@/components/convocacao/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { ARQUIVO_DE_OUTRO_TIPO, ARQUIVO_GRANDE, LIMITE_DO_COMPROVANTE, TIPOS_DO_COMPROVANTE, type ContaVista } from '@/lib/api-conta-do-dia';
import { AvisoComSinal } from './secoes-da-conta';

// "LANÇAR O PAGAMENTO" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", C:157–167): a loja pagou
// no app do banco e lança aqui quando pagou e o comprovante. O formulário não grava nada: o "Lançar o pagamento" do rodapé lê a
// prévia do servidor e abre o diálogo que confirma.

/** "Quando a loja pagou": data e hora pelo seletor do navegador, na hora da loja. */
export function CampoQuandoPagou({ id, valor, aoMudar, desligado, focoInicial = false }: { id: string; valor: string; aoMudar: (v: string) => void; desligado: boolean; focoInicial?: boolean }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Quando a loja pagou</Label>
      <Input
        id={id}
        type="datetime-local"
        value={valor}
        disabled={desligado}
        onChange={(e) => aoMudar(e.target.value)}
        className="min-w-0 max-w-sm"
        {...(focoInicial ? { 'data-foco-inicial': true } : {})}
      />
    </div>
  );
}

/** O comprovante do Pix: conferido aqui antes de mandar (o tipo e os 5 MB); o servidor confere de novo, pelos bytes. */
export function CampoDoComprovante({ id, rotulo, arquivo, aoEscolher, desligado }: { id: string; rotulo: string; arquivo: File | null; aoEscolher: (f: File | null) => void; desligado: boolean }) {
  const [erro, setErro] = useState('');

  function escolher(f: File | undefined) {
    const recusa = !f ? '' : !TIPOS_DO_COMPROVANTE.includes(f.type) ? ARQUIVO_DE_OUTRO_TIPO : f.size > LIMITE_DO_COMPROVANTE ? ARQUIVO_GRANDE : '';
    setErro(recusa);
    aoEscolher(f && !recusa ? f : null);
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input
        id={id}
        type="file"
        accept={TIPOS_DO_COMPROVANTE.join(',')}
        disabled={desligado}
        aria-invalid={!!erro}
        aria-describedby={`${id}-estado`}
        onChange={(e) => escolher(e.target.files?.[0])}
        className="h-auto min-h-11 min-w-0 max-w-sm text-sm"
      />
      <p id={`${id}-estado`} className={`m-0 break-words text-xs ${erro ? 'font-semibold text-destructive' : texto2}`} role={erro ? 'alert' : 'status'}>
        {erro || (arquivo ? `✓ ${arquivo.name}` : '')}
      </p>
    </div>
  );
}

export function FormularioDoPagamento({
  c,
  pagoEm,
  arquivo,
  erro,
  desligado,
  aoMudarQuando,
  aoEscolherArquivo,
}: {
  c: ContaVista & { formulario: NonNullable<ContaVista['formulario']> };
  pagoEm: string;
  arquivo: File | null;
  /** A recusa da prévia (a hora no futuro, antes do fim do turno) ou o campo que falta. */
  erro: string | null;
  desligado: boolean;
  aoMudarQuando: (v: string) => void;
  aoEscolherArquivo: (f: File | null) => void;
}) {
  const f = c.formulario;
  return (
    <Secao id="conta-lancar" titulo="Lançar o pagamento">
      <p className="m-0 break-words">
        O Pix pelo Regem nasce desligado. Até lá, a loja paga no app do banco e lança aqui o que pagou; o lançamento libera o recibo.
      </p>
      <dl className="m-0 space-y-1.5">
        <Dado rotulo="Para">{f.para}</Dado>
        <Dado rotulo="Chave Pix">{f.chavePix ?? 'sem chave Pix na admissão'}</Dado>
        <Dado rotulo="Valor">{f.valorTexto}</Dado>
      </dl>
      {f.chaveAviso && (
        <Faixa tom="aviso" titulo="Confira a chave Pix">
          {f.chaveAviso}
        </Faixa>
      )}
      {c.inss?.ir.aConfirmar && <AvisoComSinal texto={c.inss.ir.texto} />}
      <CampoQuandoPagou id="conta-pago-em" valor={pagoEm} aoMudar={aoMudarQuando} desligado={desligado} />
      <CampoDoComprovante id="conta-comprovante" rotulo="Comprovante do Pix (PDF ou foto)" arquivo={arquivo} aoEscolher={aoEscolherArquivo} desligado={desligado} />
      {erro && (
        <p className="m-0 break-words font-semibold text-destructive" role="alert">
          {erro}
        </p>
      )}
      <p className={`m-0 break-words text-xs ${texto2}`}>
        O comprovante prova que o dinheiro saiu; o recibo, o que foi pago. O Regem guarda os dois juntos.
      </p>
    </Secao>
  );
}
