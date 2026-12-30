'use client';

import { useId, useState } from 'react';
import { apiAcidentes } from '@/lib/api-saude-acidentes';
import type { AnotadoNoCaso, QuemPodeSer } from '@/lib/saude-acidentes';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dica } from '../pecas';

// ALGUÉM SE MACHUCOU: primeiro a pessoa, com o 192 no alto. Aqui só se diz quem, onde e quando: o resto da ficha se responde depois.

export function AbrirCaso({ loja: aDaTela, voltarPara, aoFechar, aoAbrir }: { loja: string; voltarPara: string; aoFechar: () => void; aoAbrir: (id: string, r?: AnotadoNoCaso) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [pedida, setPedida] = useState(aDaTela);
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura<QuemPodeSer>(() => apiAcidentes.quem(pedida || undefined), vez, 'Não consegui ler a equipe agora.');
  const [pessoa, setPessoa] = useState('');
  /** Nulo: a pessoa ainda não mexeu, e vale o hoje da loja, que o servidor disse. Vazio: ela está digitando. */
  const [dia, setDia] = useState<string | null>(null);
  const [hora, setHora] = useState('');
  /** O caso que já existe, quando o servidor diz que esta pessoa já tem um nesse dia. */
  const [jaHa, setJaHa] = useState('');

  const q = l.tipo === 'ok' ? l.v : null;
  const campo = { rotulo: 'O dia', min: q?.de ?? '', max: q?.hoje ?? '' };
  const oDia = dia ?? q?.hoje ?? '';
  const deAgora = !!q && q.pessoas.some((p) => p.id === pessoa);
  /** A loja escolhida já é a que foi lida: enquanto a equipe dela não chega, a ficha iria com a de antes. */
  const daEscolhida = !!q && (!pedida || q.loja.id === pedida);
  const pronto = daEscolhida && deAgora && diaCabe(campo, oDia);
  const trocarLoja = (nova: string) => {
    setPedida(nova);
    setPessoa('');
    setVez((n) => n + 1);
  };
  const enviar = () => {
    if (!pronto || !q) return;
    setJaHa('');
    const oQue = { loja: q.loja.id, pessoa, dia: oDia, ...(hora ? { hora } : {}) };
    void envio.mandar(
      oQue,
      (pedido) => apiAcidentes.abrir({ ...oQue, pedido }),
      (r) => r.caso && aoAbrir(r.caso.id, r),
      (e) => {
        const { id: outro } = doErro<{ id: string }>(e);
        if (e.code === 'JA_ABERTO' && outro) setJaHa(outro);
        return false;
      },
    );
  };
  return (
    <QuadroDoEnvio titulo="Alguém se machucou" confirmar="Abrir a ficha" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div tabIndex={-1} data-foco-inicial className="focus:outline-none">
        <Faixa tom="crit" titulo="A pessoa precisa de ajuda agora? Ligue 192">
          A ficha pode esperar. Eu não dou orientação médica.
        </Faixa>
      </div>
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={l.velha} tentar={carregar} />}
      {q && (
        <>
          {q.lojas.length > 1 && (
            <div className="space-y-1">
              <Label htmlFor={`${id}-loja`}>Em que loja foi</Label>
              <Select id={`${id}-loja`} value={pedida || q.loja.id} onChange={(e) => trocarLoja(e.target.value)}>
                {q.lojas.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.nome}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor={`${id}-quem`}>Quem se machucou</Label>
            <Select id={`${id}-quem`} value={deAgora ? pessoa : ''} onChange={(e) => setPessoa(e.target.value)} aria-describedby={`${id}-quem-dica`}>
              <option value="">Escolha a pessoa</option>
              {q.pessoas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}, {p.sub}
                </option>
              ))}
            </Select>
            <p id={`${id}-quem-dica`} className="break-words text-xs text-secondary-foreground">
              {q.dica}
            </p>
          </div>
          <CampoDoDia id={`${id}-dia`} campo={campo} valor={oDia} aoMudar={setDia} />
          <div className="space-y-1">
            <Label htmlFor={`${id}-hora`}>A que horas foi (opcional)</Label>
            <Input id={`${id}-hora`} type="time" value={hora} onChange={(e) => setHora(e.target.value)} className="max-w-40" />
          </div>
        </>
      )}
      {jaHa && (
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={() => aoAbrir(jaHa)}>
          Abrir a ficha que já existe
        </Button>
      )}
      <Dica>O resto da ficha se responde depois. A loja comunica mesmo que a pessoa não fique fora.</Dica>
    </QuadroDoEnvio>
  );
}
