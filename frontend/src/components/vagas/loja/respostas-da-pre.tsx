'use client';

import type { FichaDoCandidato, PendenciaDaFicha } from '@/lib/api-candidatos';
import { texto2 } from '@/components/ui/lista';
import { brl, conducoesDaPre, diasDaPre, diasDaVaga, horaCurta, nomeDaFuncao, parouNaTexto, quandoNaFicha, RESPOSTA_DA_PRE } from '@/lib/vagas-ficha';

// AS PARTES DA FICHA QUE VÊM DA PRÉ-ENTREVISTA (frente 1 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Pré-entrevista"): "A vaga", as respostas como vieram, o transporte SÓ COMO INFORMAÇÃO (nunca critério — CI-5), as
// pendências (prontas do servidor, `pendencias.ts`) e o resumo pela IA, que nasce desligado. CI-14: nada de idade,
// nascimento, sexo, endereço, CEP nem distância — do endereço, só o bairro. Sem o sexo, os textos falam "a pessoa".

export function Item({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={`text-xs font-bold ${texto2}`}>{rotulo}</dt>
      <dd className="m-0 break-words font-semibold">{children}</dd>
    </div>
  );
}
export function Secao({ titulo, extra, children }: { titulo: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className={`flex flex-wrap items-baseline gap-x-2 font-display text-xs font-bold uppercase tracking-wider ${texto2}`}>
        <span>{titulo}</span>
        {extra && <span className="font-sans text-xs font-normal normal-case tracking-normal">{extra}</span>}
      </h3>
      {children}
    </section>
  );
}
export const Lista = ({ children }: { children: React.ReactNode }) => <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">{children}</dl>;

const ICONE_DA_PENDENCIA: Record<PendenciaDaFicha['codigo'], { icone: string; cor: string; leitor: string }> = {
  menor_noite: { icone: '✕', cor: 'bg-destructive/15 text-destructive', leitor: 'Trava a decisão' },
  sem_volta_noite: { icone: '!', cor: 'bg-warn/20 text-foreground', leitor: 'Antes de convocar' },
  sem_ctps: { icone: '!', cor: 'bg-warn/20 text-foreground', leitor: 'Antes de convocar' },
  sem_conta: { icone: '!', cor: 'bg-warn/20 text-foreground', leitor: 'Antes de convocar' },
  so_fixa: { icone: 'i', cor: 'bg-secondary text-foreground', leitor: 'Para saber' },
  adaptacao: { icone: 'i', cor: 'bg-secondary text-foreground', leitor: 'Para saber' },
};

/** A vaga numa linha: "Atendimento (salão) · noite, das 19h às 3h · loja Centro" ou a vaga CLT com os dias e o horário. */
export function linhaDaVagaDaFicha(c: FichaDoCandidato, nomes: Record<string, string>): string {
  const funcao = c.vagaClt?.funcao ?? c.funcaoNome ?? (c.funcoes?.[0] ? nomeDaFuncao(c.funcoes[0], nomes) : 'Função não informada');
  const loja = c.loja ? `loja ${c.loja}` : '';
  if (c.vagaClt) {
    const aberta = c.vagasAbertas.find((v) => v.id === c.vagaClt?.id);
    const quando = [diasDaVaga(aberta?.dias, c.vagaClt.escala), c.vagaClt.entrada && c.vagaClt.saida ? `das ${horaCurta(c.vagaClt.entrada)} às ${horaCurta(c.vagaClt.saida)}` : '']
      .filter(Boolean)
      .join(', ');
    return [funcao, `vaga CLT ${c.vagaClt.escala}`, quando, c.vagaClt.aberta ? '' : 'a vaga não está mais aberta', loja].filter(Boolean).join(' · ');
  }
  const turno = c.turno ? RESPOSTA_DA_PRE.turno[c.turno]?.toLowerCase() : '';
  const hora = c.horarioDoIntermitente ? `das ${horaCurta(c.horarioDoIntermitente.inicio)} às ${horaCurta(c.horarioDoIntermitente.fim)}` : '';
  return [funcao, [turno, hora].filter(Boolean).join(', '), loja].filter(Boolean).join(' · ');
}

/** A ficha veio da pré-entrevista (ou está nela)? As fichas do formulário (QR e link) têm outras partes. */
export const veioDaPre = (c: FichaDoCandidato) => c.origem === 'pre_entrevista' || c.situacao === 'pre_entrevista' || !!c.preConcluidaEm;

export function RespostasDaPre({ c, nomes, hoje }: { c: FichaDoCandidato; nomes: Record<string, string>; hoje: string }) {
  const pre = c.preRespostas ?? {};
  const respondeu = (chave: string) => chave in pre;
  const emAndamento = c.situacao === 'pre_entrevista';
  const livre = typeof pre.experiencia === 'string' && pre.experiencia.trim() ? pre.experiencia.trim() : null;
  const noBanco = !!c.banco.aceitoEm && !c.banco.canceladoEm;
  // a volta do turno: a pergunta fala do fim do turno ("Ônibus na volta, depois das 3h"; de dia, "às 19h")
  const fim = c.vagaClt?.saida ?? c.horarioDoIntermitente?.fim ?? null;
  const voltaDia = pre.volta_turno === 'dia' || c.turno === 'dia';
  const rotuloDaVolta = voltaDia ? `Condução na volta${fim ? `, às ${horaCurta(fim)}` : ''}` : `Ônibus na volta${fim ? `, depois das ${horaCurta(fim)}` : ', de madrugada'}`;
  const valorDoGasto = c.gastoDia !== null ? brl(c.gastoDia) : typeof pre.gasto === 'string' && pre.gasto ? `"${pre.gasto}"` : null;
  // Com as vagas em ordem, as cinco perguntas da condução ficam para a admissão (CV-14).
  const semTransporte = !emAndamento && !c.bairro && !c.tempoAteLoja && c.conducoes === null && !valorDoGasto && !c.voltaNoite;

  return (
    <>
      <Secao
        titulo="Respostas da pré-entrevista"
        extra={emAndamento ? `em andamento · ${parouNaTexto(c.parouNa)}` : `${quandoNaFicha(c.preConcluidaEm ?? c.recebidoEm, hoje)} · WhatsApp`}
      >
        <Lista>
          <Item rotulo="Função">{c.funcaoNome ?? (c.funcoes?.[0] ? nomeDaFuncao(c.funcoes[0], nomes) : '—')}</Item>
          {c.experiencia && <Item rotulo="Já trabalhou na função">{RESPOSTA_DA_PRE.experiencia[c.experiencia] ?? c.experiencia}</Item>}
          {(c.dias ?? []).length > 0 && <Item rotulo="Dias">{diasDaPre(c.dias)}</Item>}
          {c.turno && <Item rotulo="Turno">{RESPOSTA_DA_PRE.turno[c.turno] ?? c.turno}</Item>}
          {c.maiorDe18 !== null && <Item rotulo="18 anos ou mais">{c.maiorDe18 ? 'Sim' : 'Não'}</Item>}
          {c.tipoVaga && (
            <Item rotulo="Tipo de vaga">
              {RESPOSTA_DA_PRE.tipo_vaga[c.tipoVaga] ?? c.tipoVaga}
              {c.tipoVaga === 'fixa' && c.escala && c.escala !== 'tanto' ? ` · ${c.escala}` : ''}
            </Item>
          )}
          {c.ctpsDigital && <Item rotulo="Carteira de Trabalho Digital">{RESPOSTA_DA_PRE.ctps_digital[c.ctpsDigital] ?? c.ctpsDigital}</Item>}
          {c.contaBanco !== null && <Item rotulo="Conta em banco no próprio nome">{c.contaBanco ? 'Tem' : 'Não tem'}</Item>}
          {(respondeu('adaptacao') || !emAndamento) && <Item rotulo="Adaptação para a entrevista">{c.adaptacao ? `Pediu: ${c.adaptacao}` : 'Não precisa'}</Item>}
          {!emAndamento && <Item rotulo="Banco de talentos">{noBanco ? 'Quis, por 12 meses' : 'Não quis'}</Item>}
        </Lista>
        {typeof pre.dias === 'string' && pre.dias && (
          <p className="m-0 text-sm">
            Sobre os dias: &quot;{pre.dias}&quot; <span className={`text-xs ${texto2}`}>como foi escrito</span>
          </p>
        )}
        {livre && (
          <p className="m-0 rounded-lg bg-secondary p-3 text-sm">
            &quot;{livre}&quot; <span className={`block text-xs ${texto2}`}>a resposta livre, como foi escrita</span>
          </p>
        )}
      </Secao>

      <Secao titulo="Transporte · só informação">
        {semTransporte ? (
          <p className="m-0 text-sm">Esta conversa não perguntou. A pessoa responde na admissão, depois de contratada.</p>
        ) : (
          <Lista>
            <Item rotulo="Bairro">{c.bairro || '—'}</Item>
            {c.tempoAteLoja && <Item rotulo="Tempo até a loja">{RESPOSTA_DA_PRE.tempo_ate_loja[c.tempoAteLoja] ?? c.tempoAteLoja}</Item>}
            {c.conducoes !== null && <Item rotulo="Conduções">{conducoesDaPre(c.conducoes)}</Item>}
            {valorDoGasto && <Item rotulo="Gasta por dia, ida e volta">{valorDoGasto}</Item>}
            {c.voltaNoite && <Item rotulo={rotuloDaVolta}>{RESPOSTA_DA_PRE.volta_noite[c.voltaNoite] ?? c.voltaNoite}</Item>}
          </Lista>
        )}
        <p className={`m-0 text-xs ${texto2}`}>
          Não é critério de corte. O vale-transporte vai no cartão de transporte antes do turno, nunca em dinheiro. A volta de madrugada sem ônibus fica
          a confirmar com a contabilidade.
        </p>
      </Secao>
    </>
  );
}

export function PendenciasDaFicha({ pendencias }: { pendencias: PendenciaDaFicha[] }) {
  if (!pendencias.length) return null;
  return (
    <Secao titulo="Pendências">
      <ul className="m-0 list-none space-y-2 p-0">
        {pendencias.map((p) => {
          const i = ICONE_DA_PENDENCIA[p.codigo];
          return (
            <li key={p.codigo} className="flex gap-2 text-sm">
              <span className={`grid h-6 w-6 flex-none place-items-center rounded-full font-mono text-xs font-bold ${i.cor}`} aria-hidden="true">
                {i.icone}
              </span>
              <span className="min-w-0">
                <span className="sr-only">{i.leitor}: </span>
                <b className="block break-words">{p.rotulo}</b>
                {p.fazer && <span className={`block break-words ${texto2}`}>{p.fazer}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </Secao>
  );
}

export function ResumoDaIa({ resumo }: { resumo: FichaDoCandidato['resumo'] }) {
  return (
    <Secao titulo="Resumo IA" extra="menos de R$ 0,01 por ficha">
      {!resumo.ligado ? (
        <div className={`space-y-1 text-sm ${texto2}`}>
          <p className="m-0">O resumo pela IA está desligado (o padrão). A ficha mostra as respostas como vieram, e as pendências saem das respostas, por regra.</p>
          <p className="m-0">Para ligar: Pessoas › Contratação › Ajustes › Pré-entrevista no WhatsApp.</p>
        </div>
      ) : resumo.texto ? (
        <div className="space-y-1 text-sm">
          <p className="m-0">{resumo.texto}</p>
          <p className={`m-0 text-xs ${texto2}`}>Escrito pela IA com as respostas acima. Confira antes de decidir: quem decide é você.</p>
        </div>
      ) : (
        <p className={`m-0 text-sm ${texto2}`}>O resumo pela IA está ligado: ele chega alguns minutos depois de a pré-entrevista terminar.</p>
      )}
    </Secao>
  );
}
