'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { apiCandidatos, type FichaDoCandidato } from '@/lib/api-candidatos';
import { mascaraTelefone } from '@/lib/br';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Selo, hojeIso, texto2 } from '@/components/ui/lista';
import {
  brl, CARGO_ROTULO, COMECA_ROTULO, CURSO_SITUACAO_ROTULO, EQUIPE_ROTULO, GRAU_ATUAL_ROTULO, GRAU_FINAL_ROTULO, MEIO_ROTULO, nomeDaFuncao, nomeDaOrigem,
  ORIGEM_ROTULO, quandoNaFicha, SETOR_ROTULO, SITUACAO_ROTULO, SITUACOES_DA_MAO, TEMPO_ROTULO, TURNO_ESTUDO_ROTULO, UBER_ROTULO, VINCULO_ROTULO,
} from '@/lib/vagas-ficha';
import { vagaDoCandidato } from './lista-candidatos';
import { ConversaDaFicha } from './conversa-da-ficha';
import { DecisaoDoCandidato } from './decisao-do-candidato';
import { Item, Lista, linhaDaVagaDaFicha, PendenciasDaFicha, RespostasDaPre, ResumoDaIa, Secao, veioDaPre } from './respostas-da-pre';
import { ContratarComVinculo } from '@/components/admissao/contratar-com-vinculo';

// A FICHA DO CANDIDATO (gaveta; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista"): a vaga, as
// respostas da pré-entrevista, o transporte só como informação, as pendências, o resumo pela IA, a conversa e a DECISÃO com o
// PIN. A ficha do formulário (QR e link) mostra as partes dela (experiências, estudos, como chega). CI-14: antes da decisão,
// nada de idade, nascimento, sexo, endereço, CEP nem distância — do endereço, só o bairro. O funil pela mão só põe Novo, Em
// análise, Entrevista e Banco de talentos: "Aprovado" e "Não seguiu" saem da decisão; "Contratado", do Contratar (V169).
const semIcone = (s: string | undefined) => (s ?? '').replace(/^\S+\s(?=[A-ZÀ-Ú])/, '');

export function FichaCandidato({ id, nomesDasFuncoes, aoFechar, aoMudar, aoApagar }: {
  id: string; nomesDasFuncoes: Record<string, string>; aoFechar: () => void; aoMudar: () => void; aoApagar: () => void;
}) {
  const [c, setC] = useState<FichaDoCandidato | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [nota, setNota] = useState('');
  const [entrevista, setEntrevista] = useState<{ dia: string; hora: string } | null>(null);
  const [apagando, setApagando] = useState(false);
  // F4: "Contratado" passa pelo diálogo de contratar (cria o colaborador em Cadastros › Colaboradores).
  const [contratando, setContratando] = useState(false);
  // Frente 2: com o módulo "Contratação" ligado, o "Contratar" pede o vínculo e manda a pessoa para Admissões; desligado,
  // é o de sempre (cria o colaborador em Cadastros › Colaboradores). A tela só escolhe o diálogo: o servidor decide de novo.
  const [modulo, setModulo] = useState<'lendo' | 'ligado' | 'desligado' | 'erro'>('lendo');
  const [hoje, setHoje] = useState('');
  // V64: a ficha se relê depois de cada ação — só a resposta da leitura mais nova vale
  const ler = useRef(soAMaisNova()).current;
  const lerModulos = useRef(soAMaisNova()).current;

  const conferirModulo = useCallback(() => {
    setModulo('lendo');
    void lerModulos(
      () => api.modulosMeus() as Promise<Record<string, boolean> | null>,
      (m) => setModulo(m?.contratacao === true ? 'ligado' : 'desligado'),
      () => setModulo('erro'),
    );
  }, [lerModulos]);
  useEffect(() => {
    conferirModulo();
  }, [conferirModulo]);

  const carregar = useCallback(async () => {
    setHoje(hojeNaLoja());
    await ler(
      () => apiCandidatos.ficha(id),
      (f) => {
        setC(f);
        setErro('');
      },
      (e) => setErro(e instanceof Error ? e.message : 'Não deu para abrir a ficha.'),
    );
  }, [id, ler]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const fazer = async (acao: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try {
      await acao();
      toast.success(ok);
      await carregar();
      aoMudar();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.');
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const titulo = c ? (c.nome ?? `Contato ${c.contato ?? ''}`) : 'Ficha do candidato';
  if (!c)
    return (
      <Gaveta titulo={titulo} aoFechar={aoFechar}>
        {erro ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            {erro}
            <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>
              Tentar de novo
            </Button>
          </p>
        ) : (
          <p className={texto2}>Carregando a ficha…</p>
        )}
      </Gaveta>
    );

  const daPre = veioDaPre(c);
  const trabalho = (c.experiencias ?? []).filter((x) => x.tipo === 'trabalho');
  const lideranca = (c.experiencias ?? []).filter((x) => x.tipo === 'lideranca');
  const valor = c.valorIda !== null && c.valorVolta !== null ? c.valorIda + c.valorVolta : null;
  const r = c.respostas ?? {};
  const zap = `https://wa.me/55${c.telefone}`;
  const autorizou = c.comunicacao?.aceitaEm && !c.comunicacao?.canceladaEm;
  const naMao = SITUACOES_DA_MAO.includes(c.situacao) && !c.decisaoVale;
  const encerrada = c.decisaoVale && c.decisoes[0]?.decisao === 'nao_seguir';
  const podeContratar = c.situacao !== 'contratado' && c.situacao !== 'pre_entrevista' && !!c.nome && !encerrada;

  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      media
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => setApagando(true)} disabled={ocupado}>
            Apagar dados
          </Button>
          {naMao && (
            <Button type="button" variant="outline" onClick={() => setEntrevista({ dia: hojeIso(), hora: '15:00' })} disabled={ocupado}>
              📅 Marcar entrevista
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => setContratando(true)} disabled={ocupado || !podeContratar}>
            Contratar
          </Button>
          <Button type="button" onClick={() => window.open(zap, '_blank', 'noopener,noreferrer')}>
            💬 Chamar no WhatsApp
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="space-y-1">
          <div className="flex flex-wrap gap-1">
            <Selo tom={c.situacao === 'reprovado' ? 'critico' : c.situacao === 'aprovado' || c.situacao === 'contratado' ? 'ok' : 'info'}>
              {SITUACAO_ROTULO[c.situacao] ?? c.situacao}
            </Selo>
            {c.maiorDe18 === false && <Selo tom="critico">Menor de 18</Selo>}
          </div>
          <p className={`m-0 text-sm ${texto2}`}>
            protocolo {c.protocolo.slice(0, 3)}-{c.protocolo.slice(3)} · ficha de {quandoNaFicha(c.recebidoEm, hoje)}
            {c.origem && c.origem !== 'pre_entrevista' ? ` · ${nomeDaOrigem(c.origem, c.origemNome)}` : ''}
          </p>
        </div>

        {c.pessoa.aberta && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="status">
            <span className="min-w-0 flex-1 basis-60">
              <b className="block">Pediu para falar com uma pessoa {quandoNaFicha(c.pessoa.pedidaEm, hoje)}</b>
              {c.pessoa.motivo ? `"${c.pessoa.motivo}" · ` : ''}O pedido foi à gerente pelo Mister. Responda pela conversa e marque aqui.
            </span>
            <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void fazer(() => apiCandidatos.pessoaRespondida(c.id), 'Marcado como respondido.')}>
              Já respondi
            </Button>
          </div>
        )}

        <Secao titulo="A vaga">
          <p className="m-0 text-sm font-semibold">{linhaDaVagaDaFicha(c, nomesDasFuncoes)}</p>
          {c.entrevistaEm && <p className="m-0 text-sm">📅 Entrevista na loja: <b>{quandoNaFicha(c.entrevistaEm, hoje).replace(', ', ', às ')}</b></p>}
          {c.travaDoIntermitente && <Selo tom="critico">Exige 18 anos: passa das 22h</Selo>}
        </Secao>

        {daPre ? (
          <RespostasDaPre c={c} nomes={nomesDasFuncoes} hoje={hoje} />
        ) : (
          <>
            <Secao titulo="Vaga desejada">
              <div className="flex flex-wrap gap-1">
                {c.funcoes.map((fn) => (
                  <Selo key={fn} tom="neutro">
                    {nomeDaFuncao(fn, nomesDasFuncoes)}
                  </Selo>
                ))}
              </div>
              <Lista>
                <Item rotulo="Tipo e horário">{vagaDoCandidato(c) || '—'}</Item>
                {c.setores.length > 0 && <Item rotulo="Setores com facilidade">{c.setores.map((s) => semIcone(SETOR_ROTULO[s])).join(', ')}</Item>}
                {c.obsHorarios && <Item rotulo="Sobre os horários">{c.obsHorarios}</Item>}
                {c.maiorDe18 !== null && <Item rotulo="18 anos ou mais">{c.maiorDe18 ? 'Sim' : 'Não'}</Item>}
              </Lista>
            </Secao>

            <Secao titulo="Experiência">
              {c.experiencia === 'primeiro' && <p className={texto2}>Primeiro emprego.</p>}
              {trabalho.map((x, i) => (
                <div key={i} className="rounded-lg border border-border p-3">
                  <b className="block">
                    {x.funcao} — {x.empresa}
                  </b>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Selo tom="neutro">{TEMPO_ROTULO[String(x.tempo)]}</Selo>
                    <Selo tom={x.vinculo === 'carteira' ? 'ok' : 'aviso'}>{VINCULO_ROTULO[String(x.vinculo)]}</Selo>
                    {x.atual && <Selo tom="info">Trabalha lá hoje</Selo>}
                  </div>
                  {x.descricao && <p className={`mt-1 text-sm ${texto2}`}>{x.descricao}</p>}
                </div>
              ))}
            </Secao>

            {(lideranca.length > 0 || c.liderou === false) && (
              <Secao titulo="Liderança">
                {c.liderou === false && <p className={texto2}>Tem interesse, mas ainda não liderou.</p>}
                {lideranca.map((x, i) => (
                  <div key={i} className="rounded-lg border border-border p-3">
                    <b className="block">
                      {CARGO_ROTULO[String(x.cargo)]} — {x.empresa}
                    </b>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Selo tom="neutro">equipe: {EQUIPE_ROTULO[String(x.equipe)]}</Selo>
                      <Selo tom="neutro">{TEMPO_ROTULO[String(x.tempo)]}</Selo>
                      <Selo tom={x.vinculo === 'carteira' ? 'ok' : 'aviso'}>{VINCULO_ROTULO[String(x.vinculo)]}</Selo>
                    </div>
                    <p className={`mt-1 text-sm ${texto2}`}>{x.descricao}</p>
                  </div>
                ))}
              </Secao>
            )}

            <Secao titulo="Estudos e cursos">
              <Lista>
                <Item rotulo={c.estuda ? 'Estuda agora' : 'Já encerrou os estudos'}>
                  {(c.estuda ? GRAU_ATUAL_ROTULO : GRAU_FINAL_ROTULO)[c.grauEstudo ?? ''] ?? c.grauEstudo ?? '—'}
                </Item>
                <Item rotulo={c.estuda ? 'Onde estuda' : 'Onde estudou'}>{c.escola || '—'}</Item>
                {c.turnoEstudo && <Item rotulo="Turno da aula">{semIcone(TURNO_ESTUDO_ROTULO[c.turnoEstudo])}</Item>}
              </Lista>
              {(c.cursos ?? []).length === 0 ? (
                <p className={`text-sm ${texto2}`}>Nenhum curso.</p>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {c.cursos.map((x, i) => (
                    <Selo key={i} tom={x.situacao === 'concluido' ? 'ok' : x.situacao === 'fazendo' ? 'info' : 'aviso'} quebrar>
                      {x.nome} · {x.onde} · {CURSO_SITUACAO_ROTULO[x.situacao]}
                    </Selo>
                  ))}
                </div>
              )}
            </Secao>

            <Secao titulo="Como chega à loja · só informação">
              <Lista>
                <Item rotulo="Bairro">{c.bairro || '—'}</Item>
                <Item rotulo="Como vem">{(c.meios ?? []).map((m) => MEIO_ROTULO[m]).join(' + ') || '—'}</Item>
                {c.conducoes !== null && c.conducoes > 0 && <Item rotulo="Conduções (informou)">{c.conducoes >= 4 ? '4 ou mais' : c.conducoes}</Item>}
                {valor !== null && (
                  <Item rotulo="Gasta por dia (informou)">
                    {brl(valor)} — ida {brl(c.valorIda ?? 0)} · volta {brl(c.valorVolta ?? 0)}
                  </Item>
                )}
                {c.uberMotivo && (
                  <Item rotulo="Por que Uber">
                    {UBER_ROTULO[c.uberMotivo]}
                    {c.uberObs ? ` — ${c.uberObs}` : ''}
                  </Item>
                )}
              </Lista>
              <p className={`m-0 text-xs ${texto2}`}>Não é critério de corte. O vale-transporte vai no cartão de transporte antes do turno, nunca em dinheiro (CI-5).</p>
            </Secao>

            {(r.cnh || r.feriados || r.ja_trabalhou || r.indicado_por || r.sobre) && (
              <Secao titulo="Outras respostas">
                <Lista>
                  {r.cnh && (
                    <Item rotulo="CNH A / moto própria">
                      {r.cnh === 'tirando' ? 'Tirando' : r.cnh === 'sim' ? 'Sim' : 'Não'} / {r.moto === 'sim' ? 'Sim' : 'Não'}
                    </Item>
                  )}
                  {r.feriados && <Item rotulo="Feriados e datas de movimento">{{ sim: 'Sim', alguns: 'Em alguns', nao: 'Não' }[r.feriados] ?? r.feriados}</Item>}
                  {r.ja_trabalhou && <Item rotulo="Já trabalhou aqui">{r.ja_trabalhou === 'sim' ? 'Sim' : 'Não'}</Item>}
                  {r.indicado_por && <Item rotulo="Indicado por">{r.indicado_por}</Item>}
                </Lista>
                {r.sobre && <p className="rounded-lg bg-secondary p-3 text-sm">“{r.sobre}”</p>}
              </Secao>
            )}
          </>
        )}

        <PendenciasDaFicha pendencias={c.pendencias} />
        {daPre && <ResumoDaIa resumo={c.resumo} />}

        <Secao titulo="A conversa">
          <ConversaDaFicha id={c.id} hoje={hoje} />
        </Secao>

        <Secao titulo="Decisão">
          <DecisaoDoCandidato
            c={c}
            aoGravar={() => {
              void carregar();
              aoMudar();
            }}
          />
        </Secao>

        {naMao && (
          <Secao titulo="Situação">
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="group" aria-label="Situação da ficha">
              {SITUACOES_DA_MAO.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={c.situacao === s}
                  disabled={ocupado}
                  onClick={() => c.situacao !== s && void fazer(() => api.vagasSituacao(id, s), 'Situação alterada e registrada no histórico.')}
                  className={`min-h-11 rounded-lg border px-2 py-1.5 text-xs font-bold ${c.situacao === s ? 'border-foreground bg-foreground text-background' : 'border-border bg-card'}`}
                >
                  {SITUACAO_ROTULO[s]}
                </button>
              ))}
            </div>
            <p className={`m-0 text-xs ${texto2}`}>&quot;Aprovado&quot; e &quot;Não seguiu&quot; saem da decisão, com o PIN; &quot;Contratado&quot;, do Contratar.</p>
          </Secao>
        )}

        <Secao titulo="Contato">
          <Lista>
            <Item rotulo="WhatsApp">{mascaraTelefone(c.telefone)}</Item>
            {c.email && <Item rotulo="E-mail">{c.email}</Item>}
            <Item rotulo="Chegou por">
              {c.origem === 'pre_entrevista'
                ? 'Pré-entrevista no WhatsApp'
                : c.origem
                  ? nomeDaOrigem(c.origem, c.origemNome)
                  : r.origem_declarada
                    ? ORIGEM_ROTULO[r.origem_declarada]
                    : '—'}
            </Item>
            {!daPre && c.trabalhando !== null && <Item rotulo="Trabalhando agora">{c.trabalhando ? 'Sim' : 'Não'}</Item>}
            {!daPre && c.comeca && <Item rotulo="Começa">{COMECA_ROTULO[c.comeca]}</Item>}
            <Item rotulo="Mensagens e e-mails">{autorizou ? '✓ Autorizou (vagas e novidades)' : 'Não autorizou — só sobre esta ficha'}</Item>
          </Lista>
        </Secao>

        <Secao titulo="Anotações da entrevista">
          <label htmlFor="ficha-nota" className="sr-only">
            Anotação
          </label>
          <textarea
            id="ficha-nota"
            className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-base"
            maxLength={1000}
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            placeholder="Só a equipe da loja vê. Ex.: comunicativa, já usou chapa a gás…"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={ocupado || !nota.trim()}
            onClick={async () => (await fazer(() => api.vagasAnotar(id, nota.trim()), 'Anotação salva.')) && setNota('')}
          >
            Salvar anotação
          </Button>
        </Secao>

        <Secao titulo="Histórico">
          <ul className="m-0 list-none space-y-2 border-l-2 border-border pl-3">
            {(c.historico ?? []).map((h, i) => (
              <li key={i} className="text-sm">
                <time className={`block font-mono text-xs ${texto2}`}>{quandoNaFicha(h.criadoEm, hoje)}</time>
                {h.tipo === 'situacao'
                  ? `Situação: ${SITUACAO_ROTULO[h.de ?? ''] ?? h.de} → ${SITUACAO_ROTULO[h.para ?? ''] ?? h.para}`
                  : h.tipo === 'entrevista' && h.para
                    ? `Entrevista marcada para ${quandoNaFicha(h.para, hoje)}`
                    : h.tipo === 'anotacao'
                      ? `Anotação: “${h.texto}”`
                      : h.texto}
                {h.autorNome ? ` (${h.autorNome})` : ''}
              </li>
            ))}
          </ul>
          {c.expurgoEm && (
            <p className={`text-xs ${texto2}`}>A ficha se apaga sozinha em {c.expurgoEm.slice(0, 10).split('-').reverse().join('/')} se não houver contratação.</p>
          )}
        </Secao>
      </div>

      {entrevista && (
        <Dialogo
          titulo={`Marcar entrevista — ${titulo}`}
          aoFechar={() => setEntrevista(null)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setEntrevista(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={ocupado || !entrevista.dia || !entrevista.hora}
                onClick={async () => {
                  const iso = new Date(`${entrevista.dia}T${entrevista.hora}:00`).toISOString();
                  if (await fazer(() => api.vagasEntrevista(id, iso), 'Entrevista marcada. Combine com o candidato pelo WhatsApp.')) setEntrevista(null);
                }}
              >
                Marcar entrevista
              </Button>
            </>
          }
        >
          <p className={`mb-3 text-sm ${texto2}`}>A data fica na ficha e a situação vai para &quot;Entrevista&quot;.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="ent-dia" className="text-sm font-bold">
                Dia
              </label>
              <Input id="ent-dia" type="date" value={entrevista.dia} min={hojeIso()} onChange={(e) => setEntrevista({ ...entrevista, dia: e.target.value })} data-foco-inicial />
            </div>
            <div className="space-y-1">
              <label htmlFor="ent-hora" className="text-sm font-bold">
                Hora
              </label>
              <Input id="ent-hora" type="time" value={entrevista.hora} onChange={(e) => setEntrevista({ ...entrevista, hora: e.target.value })} />
            </div>
          </div>
        </Dialogo>
      )}

      {contratando && modulo === 'ligado' && (
        <ContratarComVinculo
          candidatoId={id}
          nome={titulo}
          decisao={c.decisaoVale && c.decisoes[0] && c.decisoes[0].decisao !== 'nao_seguir' ? c.decisoes[0].decisao : null}
          aoFechar={() => setContratando(false)}
          aoContratado={() => {
            void carregar();
            aoMudar();
          }}
        />
      )}

      {contratando && (modulo === 'lendo' || modulo === 'erro') && (
        <Dialogo
          titulo={`Contratar ${titulo}?`}
          aoFechar={() => setContratando(false)}
          rodape={
            <Button type="button" variant="outline" onClick={() => setContratando(false)} data-foco-inicial>
              Cancelar
            </Button>
          }
        >
          {modulo === 'lendo' ? (
            <p className={`text-sm ${texto2}`}>Conferindo os módulos da empresa…</p>
          ) : (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              Não deu para conferir agora. Confira a internet e tente de novo.
              <Button type="button" variant="outline" size="sm" onClick={conferirModulo}>
                Tentar de novo
              </Button>
            </p>
          )}
        </Dialogo>
      )}

      {contratando && modulo === 'desligado' && (
        <Dialogo
          titulo={`Contratar ${titulo}?`}
          aoFechar={() => setContratando(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setContratando(false)} data-foco-inicial>
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={ocupado}
                onClick={async () => {
                  setOcupado(true);
                  try {
                    const res = await api.vagasContratar(id);
                    toast.success(
                      res.funcaoAchada
                        ? 'Colaborador criado em Cadastros › Colaboradores. Complete CPF, documentos e o exame admissional lá.'
                        : 'Colaborador criado em Cadastros › Colaboradores. Escolha a função lá e complete CPF, documentos e o exame admissional.',
                    );
                    setContratando(false);
                    await carregar();
                    aoMudar();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Não deu para contratar. Tente de novo.');
                  } finally {
                    setOcupado(false);
                  }
                }}
              >
                Criar colaborador
              </Button>
            </>
          }
        >
          <p className="text-sm">
            Cria o colaborador em <b>Cadastros › Colaboradores</b> já com nome, WhatsApp, função ({(c.funcoes ?? []).length ? nomeDaFuncao(c.funcoes[0], nomesDasFuncoes) : 'a escolher'}), vínculo{' '}
            {c.tipoVaga === 'horista' ? 'horista' : 'CLT'} e jornada {c.tipoVaga === 'horista' ? 'horista' : c.escala === '12x36' || c.escala === '5x2' ? c.escala : 'a definir'}. CPF,
            documentos e exame admissional se completam no cadastro.
          </p>
          <p className={`mt-2 text-xs ${texto2}`}>
            A função é a da loja com o mesmo nome; sem uma igual, escolha no cadastro. Contratar exige também a permissão de Cadastros.
          </p>
        </Dialogo>
      )}

      {apagando && (
        <Dialogo
          titulo={`Apagar os dados de ${titulo}?`}
          alerta
          aoFechar={() => setApagando(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setApagando(false)} data-foco-inicial>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={ocupado}
                onClick={async () => {
                  setOcupado(true);
                  try {
                    await api.vagasApagar(id);
                    toast.success('Dados apagados. A auditoria guarda só que a ficha foi apagada.');
                    aoApagar();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Não deu para apagar. Tente de novo.');
                  } finally {
                    setOcupado(false);
                  }
                }}
              >
                Apagar dados
              </Button>
            </>
          }
        >
          <p className="text-sm">
            A ficha some da base, com as respostas, experiências, cursos, anotações e histórico. Fica só o registro de que uma ficha foi apagada, por quem e
            quando — sem os dados. A decisão, se houver, fica guardada pelo prazo dela (2 anos). Não dá para desfazer.
          </p>
        </Dialogo>
      )}
    </Gaveta>
  );
}
