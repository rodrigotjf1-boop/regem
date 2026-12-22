'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { toast } from '@/lib/toast';
import { apiVencimentos, type PapelDetalhe } from '@/lib/api-vencimentos';
import { ACEITA_O_ARQUIVO, dataCheia, mensagemDoErro, somarDias, tamanhoDoArquivo } from './partes';

// VENCIMENTOS — "Já renovei" (VD-3): a baixa só fecha com o comprovante (a foto ou o PDF do papel novo) e a data nova, depois
// de hoje. O servidor confere os dois de novo (o tipo do arquivo pelos bytes, até 10 MB) e cria o papel novo, que recomeça a
// conta; o anterior vai para o histórico. O papel de saúde dá baixa só com a data (VD-9: o arquivo nunca entra). A regra da
// cidade (fase V3) PROPÕE a próxima data: a pessoa toca para usar — nada se preenche sozinho, porque vale a data do papel.

const LIMITE = 10 * 1024 * 1024;

export function DialogoRenovar({ papel, aoFechar, aoRenovar }: { papel: PapelDetalhe; aoFechar: () => void; aoRenovar: (novoId: string) => void }) {
  const saude = papel.categoria === 'saude';
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [venceEm, setVenceEm] = useState('');
  const [enviando, setEnviando] = useState(false);
  const idArquivo = useId();
  const idData = useId();
  // A data nova vem depois de hoje — o "hoje" é o da loja, que o servidor mandou com o papel.
  const minimo = somarDias(papel.hoje, 1);
  const grande = !!arquivo && arquivo.size > LIMITE;
  const proposta = papel.regra?.proxima && papel.regra.proxima >= minimo ? papel.regra.proxima : null;
  const pronto = !!venceEm && venceEm >= minimo && (saude || (!!arquivo && !grande));

  const darBaixa = async () => {
    if (!pronto) return;
    setEnviando(true);
    try {
      const r = await apiVencimentos.renovar(papel.id, venceEm, saude ? null : arquivo);
      toast.success('Baixa feita. A conta recomeçou pela data nova.');
      aoRenovar(r.id);
    } catch (e) {
      toast.error(mensagemDoErro(e, 'Não deu para dar baixa agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialogo
      titulo="Dar baixa com o comprovante"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={!pronto || enviando} onClick={darBaixa}>
            {enviando ? 'Dando baixa…' : 'Dar baixa'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm">
          {papel.nome} · {papel.loja}
        </p>
        {!saude && (
          <div className="space-y-1">
            <Label htmlFor={idArquivo}>O papel novo (foto ou PDF)</Label>
            <Input id={idArquivo} type="file" accept={ACEITA_O_ARQUIVO} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
            {arquivo && (
              <p className={`text-xs ${grande ? 'font-bold text-foreground' : texto2}`} role={grande ? 'alert' : undefined}>
                {grande ? 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.' : `${arquivo.name} · ${tamanhoDoArquivo(arquivo.size)}`}
              </p>
            )}
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor={idData}>Vence em</Label>
          <Input id={idData} type="date" min={minimo} value={venceEm} onChange={(e) => setVenceEm(e.target.value)} />
        </div>
        {proposta && (
          <div className="space-y-2 text-sm">
            <p>
              Pela regra ({papel.regra!.prazo} · {papel.regra!.onde}), a próxima data é <b className="font-mono">{dataCheia(proposta)}</b>. Vale a data escrita no papel novo.
            </p>
            <Button type="button" variant="outline" size="sm" disabled={venceEm === proposta} onClick={() => setVenceEm(proposta)}>
              {venceEm === proposta ? 'Data usada' : 'Usar esta data'}
            </Button>
          </div>
        )}
        <p className={`text-sm ${texto2}`}>
          {saude ? 'Papel de saúde não fica no Regem: a baixa é só com a data nova.' : 'Sem o papel, use "Estou resolvendo": o item continua contando.'}
        </p>
      </div>
    </Dialogo>
  );
}
