'use client';

import { useId, useState } from 'react';
import { Escolha } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiManutencao } from '@/lib/api-manutencao';
import {
  comOServico,
  corpoDoServicoMudado,
  corpoDoServicoNovo,
  doServico,
  emFrase,
  faltaNoServico,
  SERVICO_EM_BRANCO,
  type CamposDoServico,
  type EscolhaDoPrazo,
  type ServicoOferecido,
  type TelaDasOpcoes,
  type TelaDoServico,
  type UnidadeDoPrazo,
} from '@/lib/manutencao';
import { Carregando, ErroAVista, useEnvio, useTela } from './pecas';

// INCLUIR OU MUDAR UMA MANUTENÇÃO DA AGENDA. O prazo nunca vem escolhido: a pessoa diz de onde ele saiu (a regra da cidade, a referência, o
// manual ou a própria loja), e o que ninguém sabe fica "Sem data" (MT-3). Só o óleo não tem prazo: ele pede a coleta quando o recipiente enche.

/** O serviço da lista. O que outra versão do Regem gravou, e que esta não conhece, abre como "outro", com o que está escrito nele. */
const oServico = (d: TelaDasOpcoes, chave: string): ServicoOferecido | null => (chave ? (d.servicos.find((x) => x.chave === chave) ?? d.servicos.find((x) => x.escreve) ?? null) : null);
const dias = (n: number): string => (n === 1 ? '1 dia' : `${n} dias`);

export function FormularioDoServico({
  servico = null,
  aparelho = null,
  voltarPara,
  aoMudar,
  aoFechar,
}: {
  /** A que está sendo mudada; nulo = uma nova. */
  servico?: TelaDoServico | null;
  /** Na nova, o aparelho de onde a pessoa veio. */
  aparelho?: { id: string; lojaId: string } | null;
  /** Onde o foco volta se quem abriu já não está na tela. */
  voltarPara?: string;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const [idDoForm, campoDaLoja] = [useId(), useId()];
  const [lojaId, setLojaId] = useState(servico?.loja.id ?? aparelho?.lojaId ?? '');
  const [vez, setVez] = useState(0);
  const { l, carregar } = useTela(() => apiManutencao.opcoes(lojaId || null), vez, 'Não consegui abrir o formulário agora.');
  const envio = useEnvio({ aoMudar, aoFechar });
  const lido = l.tipo === 'ok' ? l.v : null;
  const escolheALoja = !servico && !aparelho && !!lido && lido.lojas.length > 1;
  // Com mais de uma loja, nenhuma vem escolhida: a manutenção não nasce na loja errada.
  const d = lido && (lojaId ? lido.loja.id === lojaId : !escolheALoja) ? lido : null;
  return (
    <Gaveta
      titulo={servico ? 'Mudar a manutenção' : 'Nova manutenção'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={idDoForm} className={BOTAO_DO_PE} disabled={!d || envio.enviando}>
            {envio.enviando ? 'Um instante…' : servico ? 'Salvar' : 'Incluir na agenda'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {l.tipo === 'lendo' && <Carregando texto="Abrindo o formulário…" />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {escolheALoja && (
          <div className="space-y-1.5">
            <Label htmlFor={campoDaLoja}>Loja</Label>
            <Select
              id={campoDaLoja}
              value={lojaId}
              onChange={(e) => {
                setLojaId(e.target.value);
                if (e.target.value) setVez((v) => v + 1);
              }}
            >
              <option value="">Escolha a loja</option>
              {lido.lojas.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        {l.tipo === 'ok' && lojaId && !d && (l.velha ? <Falhou msg={l.velha} tentar={carregar} /> : <Carregando texto="Abrindo as opções desta loja…" />)}
        {d && <Campos key={d.loja.id} id={idDoForm} d={d} servico={servico} aparelhoId={aparelho?.id ?? ''} envio={envio} aoFechar={aoFechar} />}
      </div>
    </Gaveta>
  );
}

function Campos({ id, d, servico, aparelhoId, envio, aoFechar }: { id: string; d: TelaDasOpcoes; servico: TelaDoServico | null; aparelhoId: string; envio: ReturnType<typeof useEnvio>; aoFechar: () => void }) {
  const antes = servico?.edicao ?? null;
  const [campoOnde, campoDoServico, campoDoNome, campoDoQue, campoDaUltima, campoDoPapel] = [useId(), useId(), useId(), useId(), useId(), useId()];
  const [c, setC] = useState<CamposDoServico>(() => {
    const s = antes && oServico(d, antes.chave);
    return antes && s ? doServico(antes, s) : { ...SERVICO_EM_BRANCO, aparelhoId: d.onde.some((o) => o.aparelhoId === aparelhoId) ? aparelhoId : '' };
  });
  const mudar = (campos: Partial<CamposDoServico>) => {
    envio.setErro('');
    setC((agora) => ({ ...agora, ...campos }));
  };
  const s = oServico(d, c.chave);
  const oferecidos = d.onde.find((o) => (o.aparelhoId ?? '') === c.aparelhoId)?.servicos ?? [];

  const guardar = () => {
    const falta = faltaNoServico(c, s, { deAparelho: !!c.aparelhoId, folgaMaxima: d.folgaMaxima });
    if (falta || !s) return envio.setErro(falta ?? 'Escolha o serviço.');
    if (!servico || !antes) return void envio.mandar((novo) => apiManutencao.incluirServico(corpoDoServicoNovo(novo, d.loja.id, c, s, d.folgaMaxima)));
    const corpo = corpoDoServicoMudado(servico.versao, antes, c, s, d.folgaMaxima);
    if (!corpo) return aoFechar();
    void envio.mandar(() => apiManutencao.mudarServico(servico.id, corpo));
  };

  return (
    <form
      id={id}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!envio.enviando) guardar();
      }}
    >
      {servico ? (
        <p className="break-words">
          <b>{servico.nome}</b>. {servico.que}. {servico.loja.nome}.
        </p>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={campoOnde}>De qual aparelho</Label>
            <Select id={campoOnde} value={c.aparelhoId} onChange={(e) => mudar({ ...SERVICO_EM_BRANCO, aparelhoId: e.target.value })}>
              {d.onde.map((o) => (
                <option key={o.aparelhoId ?? 'loja'} value={o.aparelhoId ?? ''}>
                  {o.nome}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={campoDoServico}>Serviço</Label>
            <Select
              id={campoDoServico}
              value={c.chave}
              onChange={(e) => {
                const novo = oServico(d, e.target.value);
                mudar(novo ? comOServico(c, novo) : { chave: '' });
              }}
            >
              <option value="">Escolha o serviço</option>
              {oferecidos.map((chave) => {
                const x = oServico(d, chave);
                return (
                  <option key={chave} value={chave}>
                    {x && !c.aparelhoId && x.nome ? `${x.nome}: ${emFrase(x.que)}` : x?.que}
                  </option>
                );
              })}
            </Select>
          </div>
        </>
      )}
      {s && (
        <>
          {!c.aparelhoId && (
            <div className="space-y-1.5">
              <Label htmlFor={campoDoNome}>O que vai ser cuidado</Label>
              <Input id={campoDoNome} autoComplete="off" maxLength={60} value={c.nome} placeholder="Exemplo: caixa de gordura do fundo" onChange={(e) => mudar({ nome: e.target.value })} />
            </div>
          )}
          {s.escreve && (
            <div className="space-y-1.5">
              <Label htmlFor={campoDoQue}>Qual é o serviço</Label>
              <Input id={campoDoQue} autoComplete="off" maxLength={80} value={c.que} placeholder="Exemplo: conferir a borracha da porta" onChange={(e) => mudar({ que: e.target.value })} />
            </div>
          )}
          {s.dica && <p className={`break-words ${texto2}`}>{s.dica}</p>}
          {s.quandoEncher ? (
            <QuandoEncher c={c} daVenda={d.porDiaPelaVenda} mudar={mudar} />
          ) : (
            <OPrazo c={c} s={s} comoEsta={servico && antes && doServico(antes, s).prazo === 'como_esta' ? `${servico.prazo.cada}. ${servico.prazo.origem}.` : null} mudar={mudar} />
          )}
          <QuemFaz c={c} s={s} d={d} mudar={mudar} />
          <Secao titulo="A última vez">
            <div className="space-y-1.5">
              <Label htmlFor={campoDaUltima}>{servico ? 'A última vez, antes da agenda (opcional)' : 'Quando foi (opcional)'}</Label>
              <Input id={campoDaUltima} type="date" max={d.hoje} className="max-w-52" value={c.ultimaEm} onChange={(e) => mudar({ ultimaEm: e.target.value })} />
              <p className={`break-words ${texto2}`}>
                {servico ? 'O que foi anotado em "Já foi feito" vale no lugar desta data.' : s.quandoEncher ? 'O dia em que levaram o óleo pela última vez.' : 'Em branco, fica "Sem data": eu não invento uma.'}
              </p>
            </div>
          </Secao>
          {antes && antes.papeis.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor={campoDoPapel}>O papel em Vencimentos</Label>
              <Select id={campoDoPapel} value={c.papelId} onChange={(e) => mudar({ papelId: e.target.value })}>
                <option value="">O que vence por último</option>
                {antes.papeis.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </>
      )}
      <ErroAVista erro={envio.erro} />
    </form>
  );
}

interface Parte {
  c: CamposDoServico;
  mudar: (campos: Partial<CamposDoServico>) => void;
}

/** Cada prazo com a origem dele. A referência diz que é referência, e o número da pessoa diz se é do manual ou da loja. */
function OPrazo({ c, s, comoEsta, mudar }: Parte & { s: ServicoOferecido; /** O gravado que a lista de agora já não traz. */ comoEsta: string | null }) {
  const [campoDoNumero, campoDaUnidade] = [useId(), useId()];
  const opcoes: { id: EscolhaDoPrazo; nome: string; texto?: string }[] = [
    ...(comoEsta ? [{ id: 'como_esta' as const, nome: 'Como está hoje', texto: comoEsta }] : []),
    ...s.prazos.map((p) => ({ id: p.origem, nome: p.nome, texto: p.nota ? `${p.texto}. ${p.nota}` : p.texto })),
    { id: 'manual', nome: 'O que o manual diz', texto: 'Você escreve o número que está no manual.' },
    { id: 'loja', nome: 'Outro prazo', texto: 'O número é a loja que escolhe.' },
    { id: 'nao_sei', nome: 'Ainda não sei', texto: 'Fica na agenda como "Sem data", até alguém dizer.' },
  ];
  return (
    <Secao titulo="O prazo">
      <Escolha rotulo="De quanto em quanto tempo" opcoes={opcoes} valor={c.prazo || null} aoMudar={(prazo) => mudar({ prazo })} />
      {(c.prazo === 'manual' || c.prazo === 'loja') && (
        <div className="flex flex-wrap gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={campoDoNumero}>A cada</Label>
            <Input id={campoDoNumero} inputMode="numeric" autoComplete="off" maxLength={5} className="w-28 font-mono" value={c.prazoN} onChange={(e) => mudar({ prazoN: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={campoDaUnidade}>Dias ou meses</Label>
            <Select id={campoDaUnidade} className="w-36" value={c.prazoUnidade} onChange={(e) => mudar({ prazoUnidade: e.target.value as UnidadeDoPrazo })}>
              <option value="dia">dias</option>
              <option value="mes">meses</option>
            </Select>
          </div>
        </div>
      )}
      {s.semRegra && <p className={`break-words ${texto2}`}>{s.semRegra}</p>}
      {s.prazos.some((p) => p.url) && (
        <p className="flex flex-wrap gap-x-4">
          {s.prazos.map(
            (p) =>
              p.url && (
                <a key={p.origem} href={p.url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center font-semibold underline underline-offset-2">
                  {p.origem === 'cidade' ? 'Abrir a norma' : 'Abrir a fonte da referência'}
                </a>
              ),
          )}
        </p>
      )}
    </Secao>
  );
}

function QuandoEncher({ c, daVenda, mudar }: Parte & { daVenda: string | null }) {
  const [cabe, tem, porDia] = [useId(), useId(), useId()];
  const litros = (id: string, rotulo: string, campo: 'cabe' | 'tem' | 'porDia', ajuda?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} inputMode="decimal" autoComplete="off" maxLength={9} className="max-w-52 font-mono" value={c[campo]} onChange={(e) => mudar({ [campo]: e.target.value })} />
      {ajuda && <p className={`break-words ${texto2}`}>{ajuda}</p>}
    </div>
  );
  return (
    <Secao titulo="Quando encher">
      {litros(cabe, 'Quantos litros cabem no recipiente', 'cabe')}
      {litros(tem, 'Quantos litros tem agora', 'tem')}
      {litros(
        porDia,
        'Quantos litros entram por dia (opcional)',
        'porDia',
        daVenda ? `Em branco, eu conto pela venda de fritura: hoje, ${daVenda} por dia.` : 'Sem este número eu não sei quando enche, e a coleta fica "Sem data".',
      )}
    </Secao>
  );
}

function QuemFaz({ c, s, d, mudar }: Parte & { s: ServicoOferecido; d: TelaDasOpcoes }) {
  const [campoDaEmpresa, campoDaFolga] = [useId(), useId()];
  return (
    <Secao titulo="Quem faz">
      <Escolha
        rotulo="Quem costuma fazer"
        opcoes={[
          { id: 'equipe', nome: 'A equipe da loja', texto: `Chega a hora ${dias(d.folgaDaEquipe)} antes da data.` },
          { id: 'empresa', nome: 'Uma empresa', texto: 'Ela leva dias para marcar: chega a hora mais cedo.' },
        ]}
        valor={c.empresa ? 'empresa' : 'equipe'}
        aoMudar={(q) => mudar(q === 'empresa' ? { empresa: true, folga: c.folga || String(s.folga) } : { empresa: false })}
      />
      {c.empresa && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={campoDaEmpresa}>Nome da empresa (opcional)</Label>
            <Input id={campoDaEmpresa} autoComplete="off" maxLength={60} value={c.empresaNome} onChange={(e) => mudar({ empresaNome: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={campoDaFolga}>Quantos dias antes chamar</Label>
            <Input id={campoDaFolga} inputMode="numeric" autoComplete="off" maxLength={3} className="w-28 font-mono" value={c.folga} onChange={(e) => mudar({ folga: e.target.value })} />
          </div>
        </>
      )}
      <p className={`break-words ${texto2}`}>Num prazo curto, chega a hora na metade dele.</p>
    </Secao>
  );
}
