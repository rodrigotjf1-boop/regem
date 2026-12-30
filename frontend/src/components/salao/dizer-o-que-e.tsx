'use client';

import { useId, useMemo, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect, semAcento, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { api, handleApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { itensMudados, itensParaDizer, O_QUE_O_ITEM_E, type AbaDasCobrancas, type LojaNasCobrancas, type MarcaDoItem } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';

// DIZER O QUE É: qual item do cardápio é o couvert, a consumação mínima ou a multa de comanda. Só o que a loja disse é conferido e avisado: o
// nome só serve para perguntar.

type DeFora = { aoFechar: () => void; aoGravar: (aba: AbaDasCobrancas) => void; aoReler: () => void };
type Item = ReturnType<typeof itensParaDizer>[number];
/** O servidor aceita 60 por vez. */
const POR_VEZ = 60;
const ACHADOS_NA_TELA = 8;

export function DizerOQueE({ lojas, voltarPara, ...resto }: DeFora & { lojas: readonly LojaNasCobrancas[]; voltarPara: string }) {
  const [qual, setQual] = useState((lojas.find((l) => l.parecem.length) ?? lojas[0])?.id ?? '');
  const loja = lojas.find((l) => l.id === qual) ?? lojas[0];
  return loja ? <Formulario key={`${loja.id}:${loja.versao}`} loja={loja} lojas={lojas} aoEscolher={setQual} voltarPara={voltarPara} {...resto} /> : null;
}

function Formulario({
  loja,
  lojas,
  voltarPara,
  aoEscolher,
  aoFechar,
  aoGravar,
  aoReler,
}: DeFora & { loja: LojaNasCobrancas; lojas: readonly LojaNasCobrancas[]; voltarPara: string; aoEscolher: (id: string) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [aMais, setAMais] = useState<Item[]>([]);
  const [agora, setAgora] = useState<Record<string, MarcaDoItem | ''>>({});
  const daqui = useMemo(() => itensParaDizer(loja), [loja]);
  const itens = [...aMais, ...daqui];
  const mudaram = itensMudados(itens, agora);

  const enviar = () => {
    if (!mudaram.length || mudaram.length > POR_VEZ) return;
    const corpo = { lojaId: loja.id, versao: loja.versao, itens: mudaram };
    void envio.mandar(
      corpo,
      () => apiSalao.dizerItens(corpo),
      (aba) => {
        toast.success('Guardado.');
        aoGravar(aba);
      },
      (e) => {
        if (e.code !== 'MUDOU_NO_MEIO') return false;
        toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
        aoFechar();
        aoReler();
        return true;
      },
    );
  };

  return (
    <QuadroDoEnvio titulo="O que é cada item" confirmar="Guardar" pronto={mudaram.length > 0 && mudaram.length <= POR_VEZ} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {lojas.length > 1 && <FiltroSelect id={`${id}-loja`} rotulo="Loja" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja.id} aoMudar={aoEscolher} />}
      <p className={`break-words ${texto2}`}>Diga qual item é o couvert, a consumação mínima ou a multa. Sem isso, eu não confiro nem aviso: só o nome não basta.</p>
      {itens.length === 0 ? (
        <p className="break-words">Nenhum item do cardápio tem nome de couvert, de consumação ou de multa. Se algum for, procure abaixo.</p>
      ) : (
        <ul className="space-y-3">
          {itens.map((i) => (
            <li key={i.id} className="space-y-1">
              <Label htmlFor={`${id}-${i.id}`} className="break-words">
                {i.nome}
              </Label>
              <Select id={`${id}-${i.id}`} value={agora[i.id] ?? i.tipo} onChange={(e) => setAgora((a) => ({ ...a, [i.id]: e.target.value as MarcaDoItem | '' }))}>
                <option value="">{i.parece ? `Ainda não disse. Parece ${O_QUE_O_ITEM_E.find((o) => o.v === i.parece)!.rotulo.toLowerCase()}` : 'Ainda não disse'}</option>
                {O_QUE_O_ITEM_E.map((o) => (
                  <option key={o.v} value={o.v}>
                    {o.rotulo}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ul>
      )}
      <OutroItem jaNaLista={itens} aoEscolher={(i) => setAMais((a) => [{ ...i, tipo: '', parece: null }, ...a])} />
      <Dica>Isto não muda o item, nem o preço dele. Vale para o aviso na hora de lançar e para as cobranças desta tela.</Dica>
    </QuadroDoEnvio>
  );
}

/** O cardápio só é lido quando a pessoa procura. */
function OutroItem({ jaNaLista, aoEscolher }: { jaNaLista: readonly { id: string }[]; aoEscolher: (i: { id: string; nome: string }) => void }) {
  const [procurando, setProcurando] = useState(false);
  if (!procurando)
    return (
      <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={() => setProcurando(true)}>
        Procurar outro item do cardápio
      </Button>
    );
  return <Procura jaNaLista={jaNaLista} aoEscolher={aoEscolher} />;
}
const doCardapio = async (): Promise<{ id: string; nome: string }[]> => {
  const l: unknown = await api.produtos();
  return (Array.isArray(l) ? l : []).filter((p) => p && typeof p.id === 'string' && typeof p.nome === 'string' && p.ativo !== false).map((p) => ({ id: p.id, nome: p.nome }));
};
function Procura({ jaNaLista, aoEscolher }: { jaNaLista: readonly { id: string }[]; aoEscolher: (i: { id: string; nome: string }) => void }) {
  const id = useId();
  const { l, carregar } = useLeitura(doCardapio, 0, 'Não consegui ler o cardápio agora.');
  const [busca, setBusca] = useState('');
  const procura = semAcento(busca.trim());
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  const achados = l.tipo === 'ok' && procura.length > 1 ? l.v.filter((p) => semAcento(p.nome).includes(procura) && !jaNaLista.some((i) => i.id === p.id)) : [];
  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-busca`}>Procurar no cardápio</Label>
      <Input id={`${id}-busca`} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Escreva o nome do item" autoComplete="off" />
      <p role="status" className={`text-xs ${texto2}`}>
        {l.tipo === 'lendo' ? 'Lendo o cardápio…' : procura.length < 2 ? 'Escreva ao menos duas letras.' : achados.length === 0 ? 'Nenhum item com esse nome fora da lista.' : achados.length > ACHADOS_NA_TELA ? 'Há mais itens com esse nome. Escreva um pouco mais.' : ''}
      </p>
      {achados.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {achados.slice(0, ACHADOS_NA_TELA).map((p) => (
            <li key={p.id} className="min-w-0 max-w-full">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-10 max-w-full whitespace-normal break-words text-left"
                onClick={() => {
                  aoEscolher(p);
                  setBusca('');
                }}
              >
                Pôr na lista: {p.nome}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
