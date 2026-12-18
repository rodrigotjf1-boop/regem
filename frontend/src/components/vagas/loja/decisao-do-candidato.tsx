'use client';

import { useState } from 'react';
import { ApiError, getCategoria } from '@/lib/api';
import { apiCandidatos, type Decisao, type FichaDoCandidato, type MotivoDoNao, type VagaAberta } from '@/lib/api-candidatos';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { DECISAO_ROTULO, diasDaVaga, horaCurta, MOTIVO_DO_NAO_ROTULO, MOTIVOS_DO_NAO, quandoNaFicha, RETORNO_ROTULO } from '@/lib/vagas-ficha';
import { CampoPinDaDecisao } from './campo-pin-da-decisao';

// O BLOCO "DECISÃO" DA FICHA (frente 1 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Pré-entrevista"): quem decide é uma pessoa — o presidente ou o gerente —, com o PIN. Seguir no intermitente, numa vaga
// CLT aberta da loja (12x36 ou 5x2) ou "Não seguir" com um dos três motivos da lista fechada. A decisão fica guardada por 2
// anos e não volta atrás. As regras (a trava dos 18 anos — CI-17 —, a vaga aberta, a situação) são do SERVIDOR: a tela
// recebe `travaDoIntermitente` e `vagasAbertas[].travada` prontos e só mostra; a recusa dele aparece como veio.
// CI-14: a ficha não guarda o sexo, então os textos não têm "ela/ele" — falam "a pessoa".

/** As situações em que a ficha se decide (as mesmas do servidor, `SITUACOES_QUE_DECIDEM`). */
const SITUACOES_QUE_DECIDEM = ['novo', 'analise', 'entrevista', 'banco'];

const horario = (v: { entrada?: string | null; saida?: string | null }) => (v.entrada && v.saida ? `das ${horaCurta(v.entrada)} às ${horaCurta(v.saida)}` : '');
const linhaDaVaga = (v: VagaAberta) => [v.funcao, [diasDaVaga(v.dias, v.escala), horario(v)].filter(Boolean).join(', ')].filter(Boolean).join(', ');

function Opcao({ ativa, desligada, titulo, sub, aoEscolher }: { ativa: boolean; desligada?: boolean; titulo: string; sub: string; aoEscolher: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={ativa}
      disabled={desligada}
      onClick={aoEscolher}
      className={`min-h-14 min-w-0 rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 ${
        ativa ? 'border-foreground bg-foreground text-background' : 'border-border bg-card'
      }`}
    >
      <b className="block break-words">{titulo}</b>
      <span className={`block break-words text-xs ${ativa ? 'opacity-90' : texto2}`}>{sub}</span>
    </button>
  );
}

/** A decisão já gravada: o que foi decidido, por quem, o retorno ao candidato e o próximo passo. */
function DecisaoGravada({ c }: { c: FichaDoCandidato }) {
  const d = c.decisoes[0];
  if (!d) return null;
  const hoje = hojeNaLoja();
  const titulo =
    d.decisao === 'nao_seguir'
      ? `Candidatura encerrada: ${(MOTIVO_DO_NAO_ROTULO[d.motivo ?? ''] ?? '').toLowerCase()}`
      : d.decisao === 'intermitente'
        ? 'Seguir no intermitente'
        : `Seguir na ${DECISAO_ROTULO[d.decisao].replace('Vaga', 'vaga')}${d.vagaFuncao ? ` (${d.vagaFuncao})` : ''}`;
  const noBanco = !!c.banco.aceitoEm && !c.banco.canceladoEm;
  return (
    <div className={`space-y-1 rounded-lg border-l-4 px-3 py-2 text-sm ${d.decisao === 'nao_seguir' ? 'border-border bg-secondary' : 'border-ok bg-ok/10'}`} role="status">
      <b className="block">{titulo}</b>
      <p className="m-0">
        A decisão ficou gravada {quandoNaFicha(d.decididoEm, hoje)}
        {d.decididoPorNome ? `, com o nome de ${d.decididoPorNome} e o PIN` : ', com o PIN'}.{' '}
        {d.decisao === 'nao_seguir' ? 'Fica guardada por 2 anos e não volta atrás.' : 'O próximo passo é o "Contratar".'}
      </p>
      {d.decisao === 'nao_seguir' && noBanco && <p className="m-0">A pessoa segue no banco de talentos, que pediu, por 12 meses.</p>}
      {d.retorno && <p className={`m-0 ${d.retorno === 'enviado' || d.retorno === 'enviando' ? texto2 : 'font-semibold'}`}>{RETORNO_ROTULO[d.retorno] ?? d.retorno}</p>}
      {d.link && (
        <a href={d.link} target="_blank" rel="noopener noreferrer" className="inline-block font-bold underline">
          Mandar a resposta pelo WhatsApp
        </a>
      )}
      {d.explicacaoPedidaEm && (
        <p className="m-0 font-semibold">
          Pediu explicação {quandoNaFicha(d.explicacaoPedidaEm, hoje)}. Quem responde é você, pela conversa: diga os critérios da decisão (LGPD, art. 20).
        </p>
      )}
    </div>
  );
}

export function DecisaoDoCandidato({ c, aoGravar }: { c: FichaDoCandidato; aoGravar: () => void }) {
  const [escolha, setEscolha] = useState<Decisao | null>(null);
  const [vagaId, setVagaId] = useState('');
  const [pin, setPin] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [naoSeguir, setNaoSeguir] = useState(false);
  const [motivo, setMotivo] = useState<MotivoDoNao | ''>('');

  if (c.decisaoVale) return <DecisaoGravada c={c} />;
  if (c.situacao === 'pre_entrevista') return <p className={`text-sm ${texto2}`}>A decisão abre quando a pré-entrevista terminar.</p>;
  if (!SITUACOES_QUE_DECIDEM.includes(c.situacao)) return null;
  const cat = getCategoria();
  if (cat !== 'presidente' && cat !== 'gerente') return <p className={`text-sm ${texto2}`}>Quem decide é o presidente ou o gerente da loja, com o PIN.</p>;

  const nome = c.nome ?? 'esta pessoa';
  const v12 = c.vagasAbertas.filter((v) => v.escala === '12x36');
  const v52 = c.vagasAbertas.filter((v) => v.escala === '5x2');
  const vagasDaEscolha = escolha === 'clt_12x36' ? v12 : escolha === 'clt_5x2' ? v52 : [];
  const vaga = vagasDaEscolha.find((v) => v.id === vagaId) ?? null;
  const travado = c.travaDoIntermitente;

  const escolher = (d: Decisao) => {
    setErro(null);
    if (d === 'nao_seguir') {
      setMotivo(travado ? 'impedimento_legal' : '');
      setPin('');
      setNaoSeguir(true);
      return;
    }
    setEscolha(d);
    const lista = d === 'clt_12x36' ? v12 : d === 'clt_5x2' ? v52 : [];
    // a vaga desta ficha (a que ela pediu) primeiro; senão, a primeira aberta que não trava
    const preferida = lista.find((v) => v.id === c.vagaClt?.id && !v.travada) ?? lista.find((v) => !v.travada);
    setVagaId(preferida?.id ?? '');
  };

  const gravar = async (corpo: { decisao: Decisao; motivo?: MotivoDoNao; vagaId?: string }) => {
    setOcupado(true);
    setErro(null);
    try {
      const r = await apiCandidatos.decidir(c.id, { ...corpo, pin });
      toast.success(r.repetida ? 'Esta decisão já estava gravada.' : 'Decisão gravada.');
      setPin('');
      setNaoSeguir(false);
      setEscolha(null);
      aoGravar();
    } catch (e) {
      setErro(e instanceof ApiError || e instanceof Error ? e.message : 'Não deu para gravar a decisão. Tente de novo.');
      setPin('');
    } finally {
      setOcupado(false);
    }
  };

  const subDaClt = (lista: VagaAberta[]) => {
    if (!lista.length) return 'nenhuma vaga aberta';
    const livre = lista.filter((v) => !v.travada);
    if (!livre.length) return 'travada: menor de 18 numa vaga da noite';
    const minha = livre.find((v) => v.id === c.vagaClt?.id);
    if (minha) return `${minha.funcao} · a vaga desta ficha`;
    return livre.length === 1 ? `${livre[0].funcao} · aberta` : `${livre.length} vagas abertas`;
  };
  const subDoIntermitente =
    c.tipoVaga === 'fixa' ? 'respondeu: só vaga fixa' : c.tipoVaga === 'horista' || c.tipoVaga === 'tanto' ? 'o que a pessoa respondeu' : 'sem resposta sobre o tipo de vaga';
  // o aviso de quando a escolha não é o que a pessoa respondeu (protótipo: "…: fale com ela antes")
  const aviso =
    escolha === 'intermitente' && c.tipoVaga === 'fixa'
      ? 'A pessoa respondeu que quer só a vaga fixa: fale com ela antes.'
      : (escolha === 'clt_5x2' || escolha === 'clt_12x36') && vaga
        ? `A vaga aberta é de ${linhaDaVaga(vaga)}.${c.tipoVaga === 'horista' ? ' A pessoa respondeu que quer o intermitente: fale com ela antes.' : ''}`
        : null;

  return (
    <div className="space-y-3">
      {travado ? (
        <div className="space-y-2">
          <div className="rounded-lg border-l-4 border-destructive bg-destructive/10 px-3 py-2 text-sm" role="note">
            <b className="block">Travado: esta vaga pede 18 anos ou mais</b>
            A vaga passa das 22h, e quem tem menos de 18 anos não pode trabalhar depois desse horário (CI-17). &quot;Intermitente&quot; nesta vaga não pode ser
            escolhido. Quem encerra é você.
          </div>
          <p className={`text-sm ${texto2}`}>✕ Intermitente nesta vaga travado: menor de 18 numa vaga da noite</p>
          <Button type="button" variant="outline" onClick={() => escolher('nao_seguir')} disabled={ocupado}>
            Não seguir · motivo: impedimento legal
          </Button>
          {c.banco.aceitoEm && !c.banco.canceladoEm && (
            <p className={`text-sm ${texto2}`}>
              A pessoa pediu para ficar no banco de talentos: se abrir vaga de dia, ela recebe o aviso. No intermitente de dia, a Escala bloqueia qualquer turno
              dela que passe das 22h.
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Decisão">
            <Opcao ativa={escolha === 'intermitente'} titulo="Intermitente" sub={subDoIntermitente} aoEscolher={() => escolher('intermitente')} />
            <Opcao
              ativa={escolha === 'clt_12x36'}
              desligada={!v12.some((v) => !v.travada)}
              titulo="Vaga CLT 12x36"
              sub={subDaClt(v12)}
              aoEscolher={() => escolher('clt_12x36')}
            />
            <Opcao ativa={escolha === 'clt_5x2'} desligada={!v52.some((v) => !v.travada)} titulo="Vaga CLT 5x2" sub={subDaClt(v52)} aoEscolher={() => escolher('clt_5x2')} />
            <Opcao ativa={false} titulo="Não seguir" sub="com o motivo da lista" aoEscolher={() => escolher('nao_seguir')} />
          </div>
          {!v12.length && <p className={`text-xs ${texto2}`}>Nenhuma vaga CLT 12x36 aberta na loja: ela só abre com convenção ou acordo coletivo (CI-7).</p>}
          {vagasDaEscolha.filter((v) => !v.travada).length > 1 && (
            <div className="space-y-1">
              <label htmlFor="decisao-vaga" className="text-sm font-bold">
                Qual vaga
              </label>
              <select
                id="decisao-vaga"
                value={vagaId}
                onChange={(e) => setVagaId(e.target.value)}
                className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
              >
                {vagasDaEscolha
                  .filter((v) => !v.travada)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {linhaDaVaga(v)}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {aviso && <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">{aviso}</p>}
          {!escolha && <p className={`text-sm ${texto2}`}>Escolha &quot;Intermitente&quot;, uma vaga CLT aberta ou &quot;Não seguir&quot;.</p>}
          {escolha && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 basis-48">
                <CampoPinDaDecisao id="decisao-pin" valor={pin} aoMudar={setPin} erro={naoSeguir ? null : erro} />
              </div>
              <Button
                type="button"
                disabled={ocupado || pin.length < 4 || ((escolha === 'clt_5x2' || escolha === 'clt_12x36') && !vaga)}
                onClick={() => void gravar(escolha === 'intermitente' ? { decisao: escolha } : { decisao: escolha, vagaId })}
              >
                {ocupado ? 'Gravando…' : 'Gravar a decisão'}
              </Button>
            </div>
          )}
        </>
      )}

      {naoSeguir && (
        <Dialogo
          titulo={`Não seguir com ${nome}?`}
          alerta
          aoFechar={() => setNaoSeguir(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setNaoSeguir(false)} data-foco-inicial>
                Voltar
              </Button>
              <Button type="button" variant="destructive" disabled={ocupado || !motivo || pin.length < 4} onClick={() => motivo && void gravar({ decisao: 'nao_seguir', motivo })}>
                {ocupado ? 'Gravando…' : 'Encerrar com o motivo'}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-sm">
              A pessoa recebe o retorno no WhatsApp, com o motivo e um botão para pedir explicação. A decisão fica guardada por 2 anos e não volta atrás.
            </p>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-bold">Motivo</legend>
              {MOTIVOS_DO_NAO.map((m) => {
                const fora = travado && m !== 'impedimento_legal';
                return (
                  <label key={m} className={`flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm ${fora ? 'opacity-60' : ''}`}>
                    <input type="radio" name="decisao-motivo" value={m} checked={motivo === m} disabled={fora} onChange={() => setMotivo(m)} />
                    {MOTIVO_DO_NAO_ROTULO[m]}
                  </label>
                );
              })}
              <p className={`text-xs ${texto2}`}>
                {travado ? 'Nesta vaga, o motivo é o impedimento legal (CI-17).' : 'Só estes três motivos, para todos.'}
              </p>
            </fieldset>
            <CampoPinDaDecisao id="decisao-pin-nao" valor={pin} aoMudar={setPin} erro={erro} />
          </div>
        </Dialogo>
      )}
    </div>
  );
}
