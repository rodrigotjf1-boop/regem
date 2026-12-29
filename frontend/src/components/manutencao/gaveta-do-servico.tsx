'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Quadro } from '@/components/cozinha/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ParteDosOrcamentos, useOrcamentoDoServico, type OrcamentoNoServico } from '@/components/manutencao-nuvem/gaveta-do-orcamento';
import { QuadrosDoOrcamento } from '@/components/manutencao-nuvem/orcamentos';
import { apiManutencao } from '@/lib/api-manutencao';
import { NA_LOJA } from '@/lib/api-manutencao-nuvem';
import { corpoDaProposta, corpoDoFeito, emFrase, lerLitros, noCampo, notaCurta, TOM_NA_TELA, VALOR_ATE, type AnotacaoNaTela, type TelaDoServico } from '@/lib/manutencao';
import { reaisNoCampo } from '@/lib/manutencao-nuvem';
import type { OQueAbre } from './agenda';
import { FormularioDoServico } from './formulario-do-servico';
import { Alto, CampoDaFoto, Carregando, DialogoDaFoto, LinhasDaFicha, useEnvio, useFocoNoTopo, useFoto, useTela, type DaGaveta } from './pecas';

// A GAVETA DE UMA MANUTENÇÃO (protótipo `mockups/regem-manutencao-preventiva.html`): quando é a próxima, de onde veio o prazo, a última vez, o
// papel que fica em Vencimentos e tudo o que foi anotado. Anotar é de quem está na loja; mudar o prazo e tirar da agenda, do gerente e do
// presidente. Cada diálogo fica com o que a pessoa viu ao abrir: se alguém anotou no meio, o servidor avisa e a gaveta relê. Na nuvem, a
// gaveta tem também os orçamentos (`components/manutencao-nuvem/`).

type Quadros = { que: 'feito' | 'falha' | 'proposta' | 'quantoTem' | 'tirar' | 'mudar'; d: TelaDoServico } | { que: 'desfazer'; d: TelaDoServico; a: AnotacaoNaTela } | { que: 'foto'; titulo: string; endereco: string };

/** Sem `aoAbrir` (em Tarefas, para quem está no turno), a gaveta é a de anotar, sem os orçamentos. */
export function GavetaDoServico({ id, nome, vez, aoMudar, aoFechar, voltarPara, aoAbrir }: DaGaveta & { aoAbrir?: (o: OQueAbre) => void }) {
  const { l, carregar } = useTela(() => apiManutencao.servico(id), vez, 'Não consegui abrir esta manutenção agora.');
  const orcamento = useOrcamentoDoServico(id, vez, !!aoAbrir);
  const [quadro, setQuadro] = useState<Quadros | null>(null);
  const d = l.tipo === 'ok' ? l.v : null;
  useFocoNoTopo(d);
  const fecharQuadro = () => setQuadro(null);
  const comum = { aoFechar: fecharQuadro, aoMudar };
  return (
    <>
      <Gaveta
        titulo={d?.nome ?? nome}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {d?.naAgenda && (
              <Button type="button" variant={d.feito.principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setQuadro({ que: 'feito', d })}>
                Já foi feito
              </Button>
            )}
          </>
        }
      >
        {l.tipo === 'lendo' && <Carregando texto="Abrindo a manutenção…" />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <div className="space-y-4">
            <Alto>
              {l.v.que} · {l.v.loja.nome}
            </Alto>
            {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
            <Conteudo d={l.v} orcamento={orcamento} abrir={setQuadro} aoAbrir={aoAbrir} aoMudar={aoMudar} />
          </div>
        )}
      </Gaveta>
      {quadro?.que === 'feito' && <DialogoFeito d={quadro.d} escolhida={orcamento.escolhida} {...comum} />}
      {quadro?.que === 'falha' && <DialogoFalha d={quadro.d} {...comum} />}
      {quadro?.que === 'proposta' && <DialogoDaProposta d={quadro.d} {...comum} />}
      {quadro?.que === 'quantoTem' && <DialogoQuantoTem d={quadro.d} {...comum} />}
      {quadro?.que === 'tirar' && <DialogoTirar d={quadro.d} {...comum} />}
      {quadro?.que === 'desfazer' && <DialogoDesfazer d={quadro.d} a={quadro.a} {...comum} />}
      {quadro?.que === 'mudar' && <FormularioDoServico servico={quadro.d} {...comum} />}
      {quadro?.que === 'foto' && <DialogoDaFoto titulo={quadro.titulo} endereco={quadro.endereco} aoFechar={fecharQuadro} />}
      <QuadrosDoOrcamento quadro={orcamento.quadro} aoMudar={aoMudar} aoFechar={() => orcamento.setQuadro(null)} />
    </>
  );
}

function Conteudo({ d, orcamento, abrir, aoAbrir, aoMudar }: { d: TelaDoServico; orcamento: OrcamentoNoServico; abrir: (q: Quadros) => void; aoAbrir?: (o: OQueAbre) => void; aoMudar: () => void }) {
  return (
    <>
      <Faixa tom={TOM_NA_TELA[d.topo.tom]} titulo={d.topo.titulo}>
        {d.topo.texto}
      </Faixa>
      {d.pode.voltar && <VoltarParaAgenda d={d} aoMudar={aoMudar} />}
      {d.naoDa && (
        <Secao titulo={d.naoDa.titulo}>
          <p className="break-words text-sm">{d.naoDa.texto}</p>
          {d.naoDa.novo && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'proposta', d })}>
              {d.naoDa.novo.botao}
            </Button>
          )}
        </Secao>
      )}
      {d.quantoTem && (
        <Secao titulo="Quanto tem">
          <LinhasDaFicha linhas={d.quantoTem.linhas} />
          {d.pode.mudar && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'quantoTem', d })}>
              Dizer quanto tem agora
            </Button>
          )}
          {d.quantoTem.dica && <p className={`break-words text-sm ${texto2}`}>{d.quantoTem.dica}</p>}
        </Secao>
      )}
      <Secao titulo="O prazo">
        <Pares>
          <Par rotulo="De quanto em quanto tempo">{d.prazo.cada}</Par>
          <Par rotulo="De onde veio">
            {d.prazo.origem}
            {d.prazo.nota && <span className={`block ${texto2}`}>{d.prazo.nota}</span>}
            {d.prazo.url && (
              <a href={d.prazo.url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center font-semibold underline underline-offset-2">
                {d.prazo.nota ? 'Abrir a fonte' : 'Abrir a norma'}
              </a>
            )}
          </Par>
          <Par rotulo="Aviso">{d.prazo.aviso}</Par>
        </Pares>
        {d.falha && d.naAgenda && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'falha', d })}>
            {d.falha.botao}
          </Button>
        )}
      </Secao>
      {!NA_LOJA && aoAbrir && <ParteDosOrcamentos o={orcamento} de={{ id: d.id, nome: d.nome }} aoAbrir={aoAbrir} aoMudar={aoMudar} />}
      <UltimaVez d={d} abrir={abrir} />
      {d.antes.length > 0 && (
        <Secao titulo="O que foi anotado">
          <ol className="divide-y divide-border">
            {d.antes.map((a) => (
              <Anotada key={a.id} a={a} aoVerFoto={(endereco) => abrir({ que: 'foto', titulo: `${a.titulo}: ${a.quando}`, endereco })} aoDesfazer={() => abrir({ que: 'desfazer', d, a })} />
            ))}
          </ol>
        </Secao>
      )}
      {d.pode.mudar && (
        <Secao titulo="Esta manutenção">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'mudar', d })}>
              Mudar
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => abrir({ que: 'tirar', d })}>
              Tirar da agenda
            </Button>
          </div>
        </Secao>
      )}
    </>
  );
}

function UltimaVez({ d, abrir }: { d: TelaDoServico; abrir: (q: Quadros) => void }) {
  const u = d.ultima;
  return (
    <Secao titulo="A última vez">
      {u ? (
        <Pares>
          <Par rotulo="Quando">{u.quando}</Par>
          <Par rotulo="Quem fez">{u.quem}</Par>
          {u.custou && (
            <Par rotulo="Quanto custou">
              <b className="whitespace-nowrap font-mono">{u.custou}</b>
            </Par>
          )}
        </Pares>
      ) : (
        <p className="break-words text-sm">{d.feito.papel ? 'Nada guardado. Se você tiver o certificado, mande a foto.' : 'Nada guardado ainda.'}</p>
      )}
      {d.papel && (
        <Pares>
          <Par rotulo="O papel">
            {d.papel.texto}
            {d.papel.detalhe && <span className={`block ${texto2}`}>{d.papel.detalhe}</span>}
          </Par>
        </Pares>
      )}
      {(u?.foto || d.papel?.abrir) && (
        <div className="flex flex-wrap gap-2">
          {u?.foto && (
            <Button type="button" size="sm" variant="outline" onClick={() => abrir({ que: 'foto', titulo: `A foto da última vez: ${u.quando}`, endereco: u.foto! })}>
              Ver a foto
            </Button>
          )}
          {d.papel?.abrir && (
            <Link href={d.papel.abrir} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              {d.papel.botao}
            </Link>
          )}
        </div>
      )}
    </Secao>
  );
}

function Anotada({ a, aoVerFoto, aoDesfazer }: { a: AnotacaoNaTela; aoVerFoto: (endereco: string) => void; aoDesfazer: () => void }) {
  const qual = `${emFrase(a.titulo)}, ${emFrase(a.quando)}`;
  return (
    <li className="space-y-2 py-2 text-sm">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 basis-60">
          <b className="block break-words">
            {a.titulo}: {emFrase(a.quando)}
          </b>
          <span className={`block break-words ${texto2}`}>{a.texto}</span>
          {a.desfeita && <span className="block break-words font-semibold">{a.desfeita}</span>}
        </span>
        {a.custou && <b className="whitespace-nowrap font-mono">{a.custou}</b>}
      </div>
      {(a.foto || a.podeDesfazer) && (
        <div className="flex flex-wrap gap-2">
          {a.foto && (
            <Button type="button" size="sm" variant="outline" aria-label={`Ver a foto: ${qual}`} onClick={() => aoVerFoto(a.foto!)}>
              Ver a foto
            </Button>
          )}
          {a.podeDesfazer && (
            <Button type="button" size="sm" variant="outline" aria-label={`Desfazer: ${qual}`} onClick={aoDesfazer}>
              Desfazer
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function VoltarParaAgenda({ d, aoMudar }: { d: TelaDoServico; aoMudar: () => void }) {
  // Sem quadro para fechar: ao voltar, o botão some e o foco vai para o alto da gaveta.
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar: () => undefined });
  return (
    <div className="space-y-2">
      <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => void mandar(() => apiManutencao.mudarServico(d.id, { versao: d.versao, emUso: true }))}>
        {enviando ? 'Um instante…' : 'Voltar para a agenda'}
      </Button>
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
    </div>
  );
}

// ───────────────────────────────────────────── os diálogos ─────────────────────────────

interface DoQuadro {
  d: TelaDoServico;
  aoFechar: () => void;
  aoMudar: () => void;
}
const DeQue = ({ d }: { d: TelaDoServico }) => (
  <p className="break-words">
    <b>{d.nome}</b>. {d.que}.
  </p>
);
const NOTA_CURTA = 'Escreva um pouco mais na observação, ou deixe em branco.';

/** `escolhida`: a empresa do orçamento já vem escrita, com o preço dela, e a pessoa corrige se foi outra coisa. */
function DialogoFeito({ d, escolhida, aoFechar, aoMudar }: DoQuadro & { escolhida: OrcamentoNoServico['escolhida'] }) {
  const [campoDoDia, campoDeQuem, campoDoValor, campoDaNota] = [useId(), useId(), useId(), useId()];
  const [dia, setDia] = useState(d.feito.max);
  const [quemFez, setQuemFez] = useState((escolhida?.nome ?? d.feito.quem ?? '').slice(0, 60));
  const [reais, setReais] = useState(d.feito.custa ? reaisNoCampo(escolhida?.precoCentavos) : '');
  const [nota, setNota] = useState('');
  const [fotoRef, setFotoRef] = useState<string | null>(null);
  const foto = useFoto({ mandar: apiManutencao.subirFoto, aoChegar: (r) => setFotoRef(r.url), semFoto: 'Você pode guardar sem ela.' });
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const guardar = () => {
    if (quemFez.trim().length === 1) return setErro('Escreva o nome inteiro de quem fez, ou deixe em branco.');
    if (Number(reais || 0) > VALOR_ATE) return setErro('Confira quanto custou: o valor passa de um milhão de reais.');
    if (notaCurta(nota)) return setErro(NOTA_CURTA);
    void mandar((id) => apiManutencao.feito(d.id, corpoDoFeito({ id, versao: d.versao, dia, quemFez, reais, fotoRef, nota })));
  };
  return (
    <Quadro titulo="Já foi feito?" botao="Guardar" pronto={!!dia && !foto.foto?.indo} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <DeQue d={d} />
      <div className="space-y-1.5">
        <Label htmlFor={campoDoDia}>Quando</Label>
        <Input id={campoDoDia} data-foco-inicial type="date" required max={d.feito.max} className="max-w-52" value={dia} onChange={(e) => setDia(e.target.value)} />
        <p role="status" className="break-words font-semibold">
          {dia && (d.feito.frases[dia] ?? (dia > d.feito.max ? 'Este dia ainda não chegou.' : 'A próxima data aparece na agenda depois de guardar.'))}
        </p>
      </div>
      <CampoDaFoto f={foto} rotulo={d.feito.foto} indo="Mandando a foto…" dito="A foto vai junto com esta anotação." aoTirar={() => setFotoRef(null)} />
      <div className="space-y-1.5">
        <Label htmlFor={campoDeQuem}>Quem fez (opcional)</Label>
        <Input id={campoDeQuem} autoComplete="off" maxLength={60} value={quemFez} onChange={(e) => setQuemFez(e.target.value)} />
      </div>
      {d.feito.custa && (
        <div className="space-y-1.5">
          <Label htmlFor={campoDoValor}>Quanto custou (opcional)</Label>
          <InputMoeda id={campoDoValor} className="max-w-52" value={reais} onChange={setReais} />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={campoDaNota}>Observação (opcional)</Label>
        <textarea id={campoDaNota} rows={2} maxLength={300} className={AREA_DE_TEXTO} value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>
      {d.feito.papel && <p className={`break-words ${texto2}`}>{d.feito.papel}</p>}
    </Quadro>
  );
}

function DialogoFalha({ d, aoFechar, aoMudar }: DoQuadro) {
  const [campoDoDia, campoDaNota] = [useId(), useId()];
  const f = d.falha!;
  const [dia, setDia] = useState(f.max);
  const [nota, setNota] = useState('');
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const guardar = () => {
    if (notaCurta(nota)) return setErro(NOTA_CURTA);
    void mandar((id) => apiManutencao.falha(d.id, { id, versao: d.versao, dia, ...(nota.trim() ? { nota: nota.trim() } : {}) }));
  };
  return (
    <Quadro titulo={f.titulo} botao="Anotar" pronto={!!dia} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <DeQue d={d} />
      <div className="space-y-1.5">
        <Label htmlFor={campoDoDia}>Quando foi</Label>
        <Input id={campoDoDia} data-foco-inicial type="date" required max={f.max} className="max-w-52" value={dia} onChange={(e) => setDia(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaNota}>O que aconteceu (opcional)</Label>
        <textarea id={campoDaNota} rows={2} maxLength={300} className={AREA_DE_TEXTO} value={nota} onChange={(e) => setNota(e.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>A data da agenda não muda. Com duas vezes antes da hora, eu aviso que o prazo não está dando.</p>
    </Quadro>
  );
}

/** O prazo menor é uma proposta: quem muda é a pessoa, e o prazo passa a ser escolha da loja. */
function DialogoDaProposta({ d, aoFechar, aoMudar }: DoQuadro) {
  const novo = d.naoDa!.novo!;
  const { previa } = novo;
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo={previa.titulo} botao="Mudar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => apiManutencao.mudarServico(d.id, corpoDaProposta(d.versao, novo)))}>
      <DeQue d={d} />
      <Pares>
        <Par rotulo="Hoje">{previa.hoje}</Par>
        <Par rotulo="Fica">{previa.fica}</Par>
        {previa.aMais && (
          <Par rotulo="A mais por ano">
            <b className="whitespace-nowrap font-mono">{previa.aMais.valor}</b>
            <span className={`block ${texto2}`}>{previa.aMais.pelo}</span>
          </Par>
        )}
        <Par rotulo="A próxima">{previa.proxima}</Par>
      </Pares>
    </Quadro>
  );
}

function DialogoQuantoTem({ d, aoFechar, aoMudar }: DoQuadro) {
  const campo = useId();
  const cabe = d.edicao?.cabe ?? null;
  const [tem, setTem] = useState(noCampo(d.edicao?.tem ?? null));
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const guardar = () => {
    const litros = lerLitros(tem, true);
    if (typeof litros !== 'number') return setErro('Escreva só o número, sem ponto de milhar. Exemplo: 30 ou 7,5.');
    if (cabe !== null && litros > cabe) return setErro(`Cabem ${noCampo(cabe)} litros: confira o número.`);
    void mandar(() => apiManutencao.mudarServico(d.id, { versao: d.versao, tem: litros }));
  };
  return (
    <Quadro titulo="Quantos litros tem agora?" botao="Guardar" pronto={!!tem.trim()} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <DeQue d={d} />
      <div className="space-y-1.5">
        <Label htmlFor={campo}>Litros guardados</Label>
        <Input id={campo} data-foco-inicial inputMode="decimal" autoComplete="off" maxLength={9} className="max-w-52 font-mono" value={tem} onChange={(e) => setTem(e.target.value)} />
        {cabe !== null && <p className={texto2}>Cabem {noCampo(cabe)} litros.</p>}
      </div>
      <p className={`break-words ${texto2}`}>A data em que enche passa a contar daqui.</p>
    </Quadro>
  );
}

function DialogoTirar({ d, aoFechar, aoMudar }: DoQuadro) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro titulo="Tirar da agenda?" botao="Tirar da agenda" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void mandar(() => apiManutencao.mudarServico(d.id, { versao: d.versao, emUso: false }))}>
      <DeQue d={d} />
      <p className="break-words">Ela sai da lista, e ninguém é avisado dela. O que foi anotado continua guardado, e dá para trazer de volta em Tarefas › Manutenção, na Agenda, em &quot;Fora da agenda&quot;.</p>
    </Quadro>
  );
}

/** Desfazer é mais uma linha, com o motivo: a errada continua à vista. */
function DialogoDesfazer({ d, a, aoFechar, aoMudar }: DoQuadro & { a: AnotacaoNaTela }) {
  const campo = useId();
  const [motivo, setMotivo] = useState('');
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro
      titulo="Desfazer esta anotação?"
      botao="Desfazer"
      pronto={motivo.trim().length >= 3}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => apiManutencao.desfazer(d.id, { id, versao: d.versao, registroId: a.id, motivo: motivo.trim() }))}
    >
      <DeQue d={d} />
      <Pares>
        <Par rotulo={a.titulo}>{a.quando}</Par>
        <Par rotulo="Anotação">{a.texto}</Par>
      </Pares>
      <div className="space-y-1.5">
        <Label htmlFor={campo}>Por que desfazer</Label>
        <textarea id={campo} data-foco-inicial rows={2} maxLength={200} className={AREA_DE_TEXTO} value={motivo} placeholder="Exemplo: foi em outro aparelho" onChange={(e) => setMotivo(e.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>Ela continua à vista, com este motivo, e a data volta ao que era antes dela.</p>
    </Quadro>
  );
}
