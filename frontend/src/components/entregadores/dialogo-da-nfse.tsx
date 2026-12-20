'use client';

import { useState } from 'react';
import { deQuem } from '@/components/conta-do-dia/situacao';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { aPagarDoErro, apiEntregadores, type EntregadorAberto, type PagamentoDoMei } from '@/lib/api-entregadores';
import { reais } from '@/lib/api-convocacao';
import { cnpjLimpo, cnpjValido, mascaraCnpj } from '@/lib/br';
import { toast } from '@/lib/toast';
import { CampoDeArquivo } from './campo-de-arquivo';
import { periodoEscrito, primeiroNome } from './textos';
import { useAcao } from './use-acao';

// ANEXAR A NFS-e DO MEI (protótipo, aba "Entregadores"): o arquivo e o que está escrito na nota — número, dia, CNPJ e valor. Quem
// anexa copia da nota, e o servidor compara com o CNPJ do cadastro e com as entregas em aberto: por isso nada vem preenchido. A
// nota paga as entregas mais antigas até o valor dela, e as de depois ficam para a próxima. O valor que não fecha com nenhum corte
// das entregas é recusado (NFSE_VALOR), com a frase do servidor e o total em aberto de agora, que aparece aqui.
export function DialogoDaNfse({ e, p, aoFechar, aoMudar }: { e: EntregadorAberto; p: PagamentoDoMei; aoFechar: () => void; aoMudar: () => void }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [numero, setNumero] = useState('');
  const [emitidaEm, setEmitidaEm] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [valor, setValor] = useState('');
  const [aPagar, setAPagar] = useState(p.aPagarCentavos);
  const { ocupado, erro, setErro, fazer } = useAcao<'anexar'>();
  const centavos = valor ? Math.round(Number(valor) * 100) : 0;

  const oQueFalta = (): string => {
    if (!arquivo) return 'Escolha o arquivo da NFS-e (PDF ou foto).';
    if (!numero.trim()) return 'Informe o número da nota.';
    if (!emitidaEm) return 'Informe o dia em que a nota foi emitida.';
    if (!cnpjValido(cnpj)) return 'Confira o CNPJ escrito na nota.';
    if (centavos <= 0) return 'Informe o valor da nota.';
    return '';
  };

  const anexar = (ev: React.FormEvent) => {
    ev.preventDefault();
    const falta = oQueFalta();
    if (falta || !arquivo) {
      setErro(falta);
      return;
    }
    void fazer(
      'anexar',
      async () => {
        await apiEntregadores.anexarNfse(e.colaboradorId, { arquivo, numero: numero.trim(), emitidaEm, cnpj: cnpjLimpo(cnpj), valorCentavos: centavos });
        toast.success('NFS-e anexada. O pagamento já pode sair.');
        aoMudar();
      },
      'Não deu para anexar a NFS-e. Tente de novo.',
      (erroDoServidor) => {
        const agora = aPagarDoErro(erroDoServidor);
        if (agora != null) setAPagar(agora);
        return false;
      },
    );
  };
  const limpar = () => setErro('');

  return (
    <Dialogo
      titulo="Anexar a NFS-e"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara="pagamento-do-mei"
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="anexar-nfse" disabled={!!ocupado}>
            {ocupado ? 'Anexando…' : 'Anexar'}
          </Button>
        </>
      }
    >
      <form id="anexar-nfse" onSubmit={anexar} className="space-y-3 text-sm">
        <p className="m-0 break-words">
          Copie da nota {deQuem(primeiroNome(e.nome), e.sexo ?? null)}.
          {aPagar != null && (
            <>
              {' '}
              As entregas em aberto de {periodoEscrito(p.periodo)} somam <b className="whitespace-nowrap">{reais(aPagar)}</b>.
            </>
          )}
        </p>
        <CampoDeArquivo
          id="nfse-arquivo"
          rotulo="Arquivo da NFS-e (PDF ou foto)"
          arquivo={arquivo}
          aoEscolher={(f) => {
            setArquivo(f);
            limpar();
          }}
          desligado={!!ocupado}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="nfse-numero">Número da nota</Label>
            <Input
              id="nfse-numero"
              value={numero}
              maxLength={40}
              autoComplete="off"
              disabled={!!ocupado}
              onChange={(ev) => {
                setNumero(ev.target.value);
                limpar();
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nfse-emitida">Emitida em</Label>
            <Input
              id="nfse-emitida"
              type="date"
              value={emitidaEm}
              max={e.hoje}
              disabled={!!ocupado}
              onChange={(ev) => {
                setEmitidaEm(ev.target.value);
                limpar();
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nfse-cnpj">CNPJ de quem emitiu</Label>
            <Input
              id="nfse-cnpj"
              value={cnpj}
              autoComplete="off"
              disabled={!!ocupado}
              onChange={(ev) => {
                setCnpj(mascaraCnpj(ev.target.value));
                limpar();
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nfse-valor">Valor da nota</Label>
            <InputMoeda
              id="nfse-valor"
              descritoPor="nfse-valor-dica"
              value={valor}
              disabled={!!ocupado}
              onChange={(v) => {
                setValor(v);
                limpar();
              }}
            />
          </div>
        </div>
        <p id="nfse-valor-dica" className={`m-0 break-words text-xs ${texto2}`}>
          A nota paga as entregas em aberto, da mais antiga em diante, até o valor dela. As de depois ficam para a próxima.
        </p>
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
