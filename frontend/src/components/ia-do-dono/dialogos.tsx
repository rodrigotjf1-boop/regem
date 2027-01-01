'use client';

import { useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import {
  ASSUNTOS, ASSUNTOS_DE_INICIO, ateDepoisDeRenovar, dataInteira, deQuem, IAS, NOME_DA_IA, oQueVe, PEDE_RELER, PODE, rotuloDaPessoa, type Assunto, type Ia, type LigacaoNaTela, type QuadroDoPresidente,
} from '@/lib/ia-do-dono';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Dica, Escolher, Lista, Marcar, Quadro, useDecisao } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ComoLigar, ID_DAS_LIGACOES } from './as-ligacoes';

// AS DECISÕES DO PRESIDENTE sobre a IA dele: ligar, mudar o que ela vê, renovar, religar e desligar. Todas pedem o PIN de aprovação, menos
// desligar. O servidor confere tudo de novo, e quando a tela está velha ela se relê em vez de repetir.

export type Decidir = { o: 'ligar'; ia?: Ia; pessoaId?: string } | { o: 'mudar' | 'renovar' | 'religar' | 'desligar'; id: string };
type Comum = { aoFeito: (texto: string, saiu?: boolean) => void; aoReler: () => void; aoFechar: () => void };

export function Decisoes({ d, q, ...comum }: Comum & { d: Decidir; q: QuadroDoPresidente }) {
  // A ligação de quando o diálogo abriu: a releitura de cada minuto não troca o que a pessoa está confirmando.
  const [l] = useState(() => (d.o === 'ligar' ? null : (q.ligacoes.find((x) => x.id === d.id) ?? null)));
  if (d.o === 'ligar') return <Ligar q={q} ia={d.ia} pessoaId={d.pessoaId} {...comum} />;
  if (!l) return null;
  if (d.o === 'mudar') return <Mudar l={l} {...comum} />;
  if (d.o === 'renovar') return <Renovar l={l} q={q} {...comum} />;
  if (d.o === 'religar') return <Religar l={l} {...comum} />;
  return <Desligar l={l} {...comum} />;
}

// ── o que ela pode ver ──

function OQuePodeVer({ marcados, pode, aoMudar }: { marcados: readonly Assunto[]; pode: readonly Assunto[]; aoMudar: (a: Assunto[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">O que ela pode ver</legend>
      {ASSUNTOS.filter((a) => pode.includes(a) || marcados.includes(a)).map((a) => (
        <Marca key={a} id={`ia-ve-${a}`} marcada={marcados.includes(a)} aoMudar={(sim) => aoMudar(ASSUNTOS.filter((x) => (x === a ? sim : marcados.includes(x))))}>
          {PODE[a].nome}
          <span className={`block font-normal ${texto2}`}>{PODE[a].oQue}</span>
        </Marca>
      ))}
    </fieldset>
  );
}

// ── ligar ──

function Ligar({ q, ia: iaPedida, pessoaId: pessoaPedida, aoFeito, aoReler, aoFechar }: Comum & { q: QuadroDoPresidente; ia?: Ia; pessoaId?: string }) {
  const [pessoas] = useState(() => [...q.pessoas].sort((a, b) => Number(b.eu) - Number(a.eu)));
  const [ia, setIa] = useState<Ia>(iaPedida ?? IAS[0]);
  const [pessoaId, setPessoaId] = useState(() => (pessoas.some((p) => p.id === pessoaPedida) ? pessoaPedida! : (pessoas[0]?.id ?? '')));
  const [assuntos, setAssuntos] = useState<Assunto[]>([...ASSUNTOS_DE_INICIO]);
  const [entendi, setEntendi] = useState(false);
  const [criada, setCriada] = useState<{ endereco: string | null; ate: string } | null>(null);
  // Nasce com o diálogo: a mesma tentativa, repetida porque a resposta não chegou, é a mesma ligação (V149).
  const [id] = useState(() => crypto.randomUUID());
  const p = usePin(apiIaDoDono.pin);
  const d = useDecisao({ p, aoReler, pedeReler: PEDE_RELER });
  const pessoa = pessoas.find((x) => x.id === pessoaId) ?? null;
  const vai = assuntos.filter((a) => pessoa?.assuntos.includes(a));
  const pronto = !!pessoa && vai.length > 0 && entendi && p.completo && !p.travado;

  const mandar = () => {
    if (pronto) void d.mandar(() => apiIaDoDono.criar({ id, ia, pessoaId, assuntos: vai, entendi, pin: p.pin }), setCriada, 'Não consegui criar o endereço agora.');
  };
  if (criada)
    return (
      <EnderecoCriado
        ia={ia}
        eu={!!pessoa?.eu}
        dono={pessoa?.nome ?? ''}
        ate={criada.ate}
        endereco={criada.endereco}
        aoFechar={() => {
          aoFechar();
          aoFeito(`${NOME_DA_IA[ia]}: ligação criada. Vale até ${dataInteira(criada.ate)}.`);
        }}
      />
    );
  if (!pessoas.length)
    return (
      <Dialogo titulo="Ligar uma IA" aoFechar={aoFechar} voltarPara={ID_DAS_LIGACOES}>
        <p className="text-sm">Ninguém da empresa pode ter uma ligação agora. É preciso estar ligado a uma loja e ver, no Regem, pelo menos uma das quatro partes.</p>
      </Dialogo>
    );
  return (
    <Quadro titulo="Ligar uma IA" botao="Criar o endereço" pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={ID_DAS_LIGACOES} focoNoCampo>
      <Escolher id="ia-qual" rotulo="Qual" valor={ia} opcoes={IAS.map((v) => ({ v, rotulo: NOME_DA_IA[v] }))} aoMudar={setIa} foco />
      <Escolher id="ia-de-quem" rotulo="De quem" valor={pessoaId} opcoes={pessoas.map((x) => ({ v: x.id, rotulo: rotuloDaPessoa(x) }))} aoMudar={setPessoaId} />
      <OQuePodeVer marcados={vai} pode={pessoa?.assuntos ?? []} aoMudar={setAssuntos} />
      <Marca id="ia-entendi" marcada={entendi} aoMudar={setEntendi}>
        Entendi: o que ela ler fica com a empresa da IA, pelas regras dela
      </Marca>
      <BlocoDoPin p={p} id="ia-pin-ligar" oQue="Ligar uma IA" aoConfirmar={mandar} />
    </Quadro>
  );
}

/** O endereço aparece uma vez só: o Regem guarda a impressão dele, e não o próprio. */
function EnderecoCriado({ ia, eu, dono, ate, endereco, aoFechar }: { ia: Ia; eu: boolean; dono: string; ate: string; endereco: string | null; aoFechar: () => void }) {
  const campo = useRef<HTMLInputElement>(null);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(endereco ?? '');
      toast.success('Endereço copiado.');
    } catch {
      campo.current?.select();
      toast.error('Não deu para copiar daqui. O endereço está marcado: copie pelo menu do aparelho.');
    }
  };
  return (
    <Dialogo
      titulo={endereco ? 'Endereço criado' : 'A ligação já estava criada'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={ID_DAS_LIGACOES}
      rodape={
        <Button type="button" variant={endereco ? 'outline' : undefined} className={BOTAO_DO_PE} onClick={aoFechar}>
          {endereco ? 'Já colei' : 'Fechar'}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        {endereco ? (
          <>
            <p>{eu ? 'Cole na sua IA.' : `Mande para ${dono} colar na IA dessa pessoa. Só a conta dela no Regem autoriza.`} Ele aparece só agora.</p>
            <div className="space-y-2">
              <Label htmlFor="ia-endereco">O endereço da ligação</Label>
              <Input id="ia-endereco" ref={campo} readOnly value={endereco} data-foco-inicial onFocus={(e) => e.currentTarget.select()} className="font-mono" />
              <Button type="button" className={BOTAO_DO_PE} onClick={() => void copiar()}>
                <Copy className="h-4 w-4" aria-hidden="true" /> Copiar o endereço
              </Button>
            </div>
            <ComoLigar de={2} />
            <Dica>
              O {NOME_DA_IA[ia]} lê até {dataInteira(ate)}. Quem tiver o endereço ainda precisa entrar com a conta certa do Regem.
            </Dica>
          </>
        ) : (
          <Faixa tom="aviso" titulo="O endereço já apareceu uma vez">
            Se ninguém copiou, desligue esta ligação e ligue outra. O Regem não guarda o endereço.
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

// ── as que já existem ──

function Mudar({ l, aoFeito, aoReler, aoFechar }: Comum & { l: LigacaoNaTela }) {
  const [assuntos, setAssuntos] = useState<Assunto[]>(l.assuntos.filter((a) => l.podeVer.includes(a)));
  const p = usePin(apiIaDoDono.pin);
  const d = useDecisao({ p, aoReler, pedeReler: PEDE_RELER });
  const pronto = assuntos.length > 0 && assuntos.join() !== l.assuntos.join() && p.completo && !p.travado;
  const mandar = () => {
    if (pronto) void d.mandar(() => apiIaDoDono.mudar(l.id, { assuntos, versao: l.versao, pin: p.pin }), () => aoFeito('Vale a partir de agora.'), 'Não consegui mudar agora.');
  };
  return (
    <Quadro titulo="O que ela pode ver" botao="Salvar" pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={ID_DAS_LIGACOES}>
      <p>{deQuem(l)}.</p>
      <OQuePodeVer marcados={assuntos} pode={l.podeVer} aoMudar={setAssuntos} />
      <BlocoDoPin p={p} id="ia-pin-mudar" oQue="Mudar o que ela vê" aoConfirmar={mandar} />
    </Quadro>
  );
}

function Renovar({ l, q, aoFeito, aoReler, aoFechar }: Comum & { l: LigacaoNaTela; q: QuadroDoPresidente }) {
  const vencida = l.situacao === 'vencida';
  const p = usePin(apiIaDoDono.pin);
  const d = useDecisao({ p, aoReler, pedeReler: PEDE_RELER });
  const pronto = p.completo && !p.travado;
  const mandar = () => {
    if (pronto) void d.mandar(() => apiIaDoDono.renovar(l.id, { versao: l.versao, pin: p.pin }), (r) => aoFeito(`${vencida ? 'Ligada de novo' : 'Renovada'}. Vale até ${dataInteira(r.ate)}.`), 'Não consegui renovar agora.');
  };
  return (
    <Quadro titulo={vencida ? 'Ligar de novo' : 'Renovar'} botao={vencida ? 'Ligar' : 'Renovar'} pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={ID_DAS_LIGACOES}>
      <Pares>
        <Par rotulo="IA">{deQuem(l)}</Par>
        <Par rotulo="Ela vê">{oQueVe(l.assuntos)}</Par>
        <Par rotulo="Onde">{l.onde}</Par>
        <Par rotulo="Passa a valer até">{dataInteira(ateDepoisDeRenovar(l.ate, q.ajuste.valeDias, q.hoje))}</Par>
      </Pares>
      <BlocoDoPin p={p} id="ia-pin-renovar" oQue="Renovar" aoConfirmar={mandar} />
    </Quadro>
  );
}

function Religar({ l, aoFeito, aoReler, aoFechar }: Comum & { l: LigacaoNaTela }) {
  const [porque, setPorque] = useState<'pergunta' | 'tarefa' | null>(null);
  const pelaConta = l.parou?.por !== 'codigo';
  const p = usePin(apiIaDoDono.pin);
  const d = useDecisao({ p, aoReler, pedeReler: PEDE_RELER });
  // A que parou pelo código de entrada não foi por tantas consultas: não há o que escolher.
  const pronto = (!pelaConta || !!porque) && p.completo && !p.travado;
  const mandar = () => {
    if (pronto)
      void d.mandar(
        () => apiIaDoDono.religar(l.id, { porque: pelaConta ? porque : null, versao: l.versao, pin: p.pin }),
        (r) => aoFeito(r.ligarDeNovo ? 'Religada. Agora autorize de novo na sua IA, com o mesmo endereço.' : 'Religada.'),
        'Não consegui religar agora.',
      );
  };
  return (
    <Quadro titulo="Religar" botao="Religar" pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={ID_DAS_LIGACOES} focoNoCampo={pelaConta}>
      <p>{deQuem(l)}. Ela volta a ler o que já podia.</p>
      {pelaConta ? (
        <Marcar
          legenda="Por que foram tantas"
          nome="ia-porque"
          valor={porque}
          opcoes={[
            { v: 'pergunta', rotulo: 'Foi uma pergunta minha' },
            { v: 'tarefa', rotulo: 'Foi uma tarefa agendada na minha IA', apoio: 'Mude o horário ou o tamanho dela.' },
          ]}
          aoMudar={setPorque}
        />
      ) : (
        <Dica>Um código de entrada foi usado duas vezes. Depois de religar, a sua IA pede para autorizar de novo.</Dica>
      )}
      <BlocoDoPin p={p} id="ia-pin-religar" oQue="Religar" aoConfirmar={mandar} />
    </Quadro>
  );
}

function Desligar({ l, aoFeito, aoReler, aoFechar }: Comum & { l: LigacaoNaTela }) {
  const d = useDecisao({ aoReler, pedeReler: PEDE_RELER });
  return (
    <Quadro
      titulo="Desligar"
      botao="Desligar"
      d={d}
      aoFechar={aoFechar}
      aoMandar={() => void d.mandar(() => apiIaDoDono.desligar(l.id), () => aoFeito('Desligada.', true), 'Não consegui desligar agora.')}
      voltarPara={ID_DAS_LIGACOES}
    >
      <p>{deQuem(l)}. O endereço para de funcionar na hora.</p>
      {l.situacao === 'parada' ? (
        <Lista itens={['Troque a senha da sua conta nessa IA.', 'Veja se há outra pessoa usando a conta.']} />
      ) : (
        <Dica>O que ela já leu continua na sua IA. Apague lá, se quiser.</Dica>
      )}
    </Quadro>
  );
}
