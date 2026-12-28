'use client';

import { useEffect, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import {
  APARELHOS, casoEmBranco, COMOS, corpoDaCorrecao, corpoDoCaso, faltaNoCaso, formDoCaso, GRUPOS, NINGUEM, O_QUE_HOUVE, primeiroDiaDoCaso, soALojaSabe,
  type Aparelho, type CampoDoCaso, type CasoDoPresidente, type Como, type FormDoCaso, type LojaDosCasos, type OpcoesDoCaso, type SimNaoOuNaoSei,
} from '@/lib/casos-da-loja';
import { soNumeros } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { useLeitura, type Leitura } from '@/components/relatorios/leitura';
import { Campo, DiaEHora, Escolhas, ligado, recadoDoPe, useEnvio, useTentativa, type Alvo, type DoDialogo } from './pecas';

// OS FATOS DE UM CASO (CD-11): "Sumiu ou vazou", para quem está na loja abrir, e "Corrigir o caso", do presidente. A hora em que a loja soube já vem com
// a de agora, e é dela que o prazo conta. Quem usava o aparelho nunca vem escolhido: é por essa pessoa que o Regem sai dos aparelhos. O que ninguém sabe
// segue em branco, e o caso abre do mesmo jeito.

const NOVO = 'caso-novo';
const CORRIGIR = 'caso-corrigir';
const WHATSAPP_NELE: readonly { v: SimNaoOuNaoSei; rotulo: string }[] = [
  { v: 'nao_sei', rotulo: 'Não sei' },
  { v: 'sim', rotulo: 'Sim' },
  { v: 'nao', rotulo: 'Não' },
];

/** Quem trabalha na loja, e os aparelhos dela. */
const useOpcoes = (lojaId: string) => useLeitura<OpcoesDoCaso>(() => apiDados.opcoesDoCaso(lojaId), lojaId ? `caso:${lojaId}` : '', !!lojaId);

/** A pessoa ou o aparelho saiu da lista entre um toque e outro: a lista vem de novo, e o que foi escrito fica. */
function saiuDaLista(e: ApiError, opcoes: Leitura<OpcoesDoCaso>, dizer: (msg: string) => void): boolean {
  if (e.code !== 'PESSOA_NAO_ENCONTRADA' && e.code !== 'APARELHO_NAO_ENCONTRADO') return false;
  dizer(handleApiError(e));
  opcoes.recarregar();
  return true;
}

export function SumiuOuVazou({ lojas, aoAbrir, aoFechar, aoMudar }: DoDialogo & { lojas: readonly LojaDosCasos[]; aoAbrir: (id: string) => void }) {
  const [f, setF] = useState<FormDoCaso>(() => ({ ...casoEmBranco(lojas), soubeDia: lojas[0]?.hoje ?? '', soubeHora: lojas[0]?.hora ?? '' }));
  // Uma chave por formulário aberto: o toque repetido devolve o caso que já nasceu, em vez de abrir outro.
  const [chave] = useState(uuid);
  const [mexeuNaHora, setMexeuNaHora] = useState(false);
  const { formulario, tentou, tentar } = useTentativa();
  const envio = useEnvio({ aoFechar, aoMudar });
  const opcoes = useOpcoes(f.lojaId);
  const mudar = (campos: Partial<FormDoCaso>) => setF((a) => ({ ...a, ...campos }));

  // A hora de agora é a do relógio da loja, lida quando a gaveta abre. Depois que a pessoa mexe nela, fica a que ela escreveu.
  const relogio = opcoes.dados;
  useEffect(() => {
    if (relogio && !mexeuNaHora) setF((a) => (a.lojaId === relogio.lojaId ? { ...a, soubeDia: relogio.hoje, soubeHora: relogio.hora } : a));
  }, [relogio, mexeuNaHora]);
  const trocarDeLoja = (lojaId: string) => {
    const l = lojas.find((x) => x.id === lojaId);
    mudar({ lojaId, usavaId: '', equipamentoId: '', ...(l && !mexeuNaHora ? { soubeDia: l.hoje, soubeHora: l.hora } : {}) });
  };

  const hoje = relogio?.hoje ?? lojas.find((l) => l.id === f.lojaId)?.hoje ?? lojas[0]?.hoje ?? f.soubeDia;
  const falta = faltaNoCaso(f, hoje);
  const erro = tentou ? falta : {};
  const recado = recadoDoPe(erro, envio.erro);
  const abrir = () => {
    tentar();
    if (Object.keys(falta).length) return envio.setErro('');
    void envio.mandar(
      () => apiDados.abrirCaso(corpoDoCaso(f, chave)),
      (r) => {
        toast.success('Os passos estão abertos.');
        aoMudar();
        aoFechar();
        aoAbrir(r.id);
      },
      (e) => {
        if (e.code !== 'CHAVE_USADA') return saiuDaLista(e, opcoes, envio.setErro);
        toast.error(handleApiError(e), 9000);
        aoMudar();
        aoFechar();
        return true;
      },
    );
  };

  return (
    <Gaveta
      titulo="Sumiu ou vazou"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={NOVO} className={BOTAO_DO_PE} disabled={envio.enviando}>
            {envio.enviando ? 'Um instante…' : 'Ver os passos'}
          </Button>
        </>
      }
    >
      <form
        ref={formulario}
        id={NOVO}
        className="space-y-5 text-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          abrir();
        }}
      >
        {lojas.length > 1 && (
          <Campo id="caso-loja" rotulo="Loja" erro={erro.lojaId}>
            <Select id="caso-loja" value={f.lojaId} onChange={(e) => trocarDeLoja(e.target.value)} {...ligado('caso-loja', { erro: erro.lojaId })}>
              <option value="">Escolha a loja</option>
              {lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </Select>
          </Campo>
        )}
        <Escolhas legenda="O que houve" opcoes={O_QUE_HOUVE} valor={f.oQue} aoMudar={(oQue) => mudar({ oQue })} erro={erro.oQue} />
        {f.oQue === 'aparelho' && (
          <div className="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2">
            <Campo id="caso-aparelho" rotulo="Qual aparelho" erro={erro.aparelho}>
              <Select id="caso-aparelho" value={f.aparelho ?? ''} onChange={(e) => mudar({ aparelho: (e.target.value || null) as Aparelho | null })} {...ligado('caso-aparelho', { erro: erro.aparelho })}>
                <option value="">Escolha</option>
                {APARELHOS.map((a) => (
                  <option key={a.v} value={a.v}>
                    {a.rotulo}
                  </option>
                ))}
              </Select>
            </Campo>
            <Campo id="caso-como" rotulo="Ele foi" erro={erro.como}>
              <Select id="caso-como" value={f.como ?? ''} onChange={(e) => mudar({ como: (e.target.value || null) as Como | null })} {...ligado('caso-como', { erro: erro.como })}>
                <option value="">Escolha</option>
                {COMOS.map((c) => (
                  <option key={c.v} value={c.v}>
                    {c.rotulo}
                  </option>
                ))}
              </Select>
            </Campo>
          </div>
        )}
        <OsFatos f={f} erro={erro} mudar={mudar} opcoes={opcoes} hoje={hoje} aoMexerNaHora={() => setMexeuNaHora(true)} />
        {relogio?.avisa === true && (
          <Faixa tom="info">O Mister avisa o presidente. Se ele estiver no horário de ficar quieto, só depois dele: ligue para ele também.</Faixa>
        )}
        {relogio?.avisa === false && <Faixa tom="aviso">O presidente não recebe este aviso pelo Mister. Fale com ele agora.</Faixa>}
        {recado && (
          <Faixa tom="critico" aoVivo>
            {recado}
          </Faixa>
        )}
      </form>
    </Gaveta>
  );
}

/** "Corrigir o caso": os fatos inteiros, como vão ficar. O que houve, o aparelho e a loja não mudam: para isso, é outro caso. */
export function CorrigirOCaso({ alvo, caso, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; caso: CasoDoPresidente }) {
  const [antes] = useState<FormDoCaso>(() => formDoCaso(caso.fatos));
  const [f, setF] = useState<FormDoCaso>(antes);
  const { formulario, tentou, tentar } = useTentativa();
  const envio = useEnvio({ aoFechar, aoMudar });
  const opcoes = useOpcoes(antes.lojaId);
  const { hoje } = caso.dias;
  const { lojaId: _daLoja, ...falta } = faltaNoCaso(f, hoje);
  const erro = tentou ? falta : {};
  const recado = recadoDoPe(erro, envio.erro);
  const mudou = JSON.stringify(f) !== JSON.stringify(antes);
  const guardar = () => {
    tentar();
    if (Object.keys(falta).length) return envio.setErro('');
    void envio.mandar(
      () => apiDados.corrigirCaso(alvo.id, corpoDaCorrecao(f, alvo.versao)),
      () => {
        toast.success('Guardado. O que estava antes continua no registro.');
        aoMudar();
        aoFechar();
      },
      (e) => saiuDaLista(e, opcoes, envio.setErro),
    );
  };

  return (
    <Gaveta
      titulo="Corrigir o caso"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={CORRIGIR} className={BOTAO_DO_PE} disabled={envio.enviando || !mudou}>
            {envio.enviando ? 'Um instante…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <form
        ref={formulario}
        id={CORRIGIR}
        className="space-y-5 text-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar();
        }}
      >
        <p>
          <b>{caso.titulo}</b>. O que estava antes continua no registro.
        </p>
        <OsFatos
          f={f}
          erro={erro}
          mudar={(campos) => setF((a) => ({ ...a, ...campos }))}
          opcoes={opcoes}
          hoje={hoje}
          ja={{ usavaId: caso.fatos.usavaId, usava: caso.quemUsava?.nome ?? null, equipamentoId: caso.fatos.equipamentoId, aparelho: caso.aparelho?.nome ?? null }}
        />
        {(f.soubeDia !== antes.soubeDia || f.soubeHora !== antes.soubeHora) && <Faixa tom="info">O prazo passa a contar dessa hora.</Faixa>}
        {f.usavaId !== antes.usavaId && (
          <Faixa tom="info">{f.usavaId === NINGUEM ? 'Sem essa pessoa, os passos dela saem da lista.' : 'O "Perdi o celular" e a troca do PIN passam a ser os dessa pessoa.'}</Faixa>
        )}
        {recado && (
          <Faixa tom="critico" aoVivo>
            {recado}
          </Faixa>
        )}
      </form>
    </Gaveta>
  );
}

/** O que o caso já tem e pode ter saído das listas da loja: continua na escolha, com o nome que tinha. */
interface JaNoCaso { usavaId: string | null; usava: string | null; equipamentoId: string | null; aparelho: string | null }

function OsFatos({
  f,
  erro,
  mudar,
  opcoes,
  hoje,
  ja,
  aoMexerNaHora,
}: {
  f: FormDoCaso;
  erro: Partial<Record<CampoDoCaso, string>>;
  mudar: (campos: Partial<FormDoCaso>) => void;
  opcoes: Leitura<OpcoesDoCaso>;
  hoje: string;
  ja?: JaNoCaso;
  aoMexerNaHora?: () => void;
}) {
  const desde = primeiroDiaDoCaso(hoje);
  return (
    <>
      <DiaEHora
        id="caso-soube"
        legenda="A loja soube em"
        dia={f.soubeDia}
        hora={f.soubeHora}
        aoMudar={(v) => {
          aoMexerNaHora?.();
          mudar({ soubeDia: v.dia, soubeHora: v.hora });
        }}
        de={desde}
        ate={hoje}
        dica="É dessa hora que o prazo conta."
        erro={erro.soube}
      />
      <DiaEHora id="caso-foi" legenda="Quando foi, se souber" dia={f.foiDia} hora={f.foiHora} aoMudar={(v) => mudar({ foiDia: v.dia, foiHora: v.hora })} de={desde} ate={hoje} erro={erro.foi} />
      {f.oQue === 'aparelho' && <DoAparelho f={f} erro={erro} mudar={mudar} opcoes={opcoes} ja={ja} />}
      {soALojaSabe(f) && <DoQueVazou f={f} erro={erro} mudar={mudar} />}
    </>
  );
}

type DosCampos = { f: FormDoCaso; erro: Partial<Record<CampoDoCaso, string>>; mudar: (campos: Partial<FormDoCaso>) => void };

function DoAparelho({ f, erro, mudar, opcoes, ja }: DosCampos & { opcoes: Leitura<OpcoesDoCaso>; ja?: JaNoCaso }) {
  const lista = opcoes.dados;
  // Quem está com a tela aberta vem na frente: é quem mais abre o caso do próprio celular.
  const equipe = [...(lista?.equipe ?? [])].sort((a, b) => Number(b.voce) - Number(a.voce));
  const aparelhos = lista?.aparelhos ?? [];
  const saiu = !!ja?.usavaId && !equipe.some((p) => p.id === ja.usavaId);
  const outro = !!ja?.equipamentoId && !aparelhos.some((a) => a.id === ja.equipamentoId);
  return (
    <>
      {opcoes.erro && (
        <Faixa tom="aviso" aoVivo>
          <p>Não consegui ler quem trabalha na loja. Se tiver pressa, escolha a última opção: dá para acertar depois.</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={opcoes.recarregar}>
            Tentar de novo
          </Button>
        </Faixa>
      )}
      <Campo id="caso-usava" rotulo="Quem usava o Regem nele" dica="O primeiro passo tira o Regem de todos os aparelhos dessa pessoa." erro={erro.usavaId}>
        <Select id="caso-usava" value={f.usavaId} onChange={(e) => mudar({ usavaId: e.target.value })} {...ligado('caso-usava', { dica: true, erro: erro.usavaId })}>
          <option value="">{!lista && opcoes.carregando ? 'Um instante, estou lendo a equipe' : 'Escolha'}</option>
          {saiu && <option value={ja.usavaId as string}>{ja.usava || 'Quem estava antes'}</option>}
          {equipe.map((p) => (
            <option key={p.id} value={p.id}>
              {[p.voce ? `${p.nome} (você)` : p.nome, p.detalhe].filter(Boolean).join(', ')}
            </option>
          ))}
          <option value={NINGUEM}>Ninguém, ou não sei</option>
        </Select>
      </Campo>
      {(aparelhos.length > 0 || outro) && (
        <Campo id="caso-equipamento" rotulo="É um destes aparelhos da loja?" dica="São os de Configurações › Equipamentos. Se for um deles, dá para desligar daqui.">
          <Select id="caso-equipamento" value={f.equipamentoId} onChange={(e) => mudar({ equipamentoId: e.target.value })} {...ligado('caso-equipamento', { dica: true })}>
            <option value="">Nenhum destes, ou não sei</option>
            {outro && <option value={ja.equipamentoId as string}>{ja.aparelho || 'O aparelho de antes'}</option>}
            {aparelhos.map((a) => (
              <option key={a.id} value={a.id}>
                {[a.nome, a.detalhe].filter(Boolean).join(', ')}
              </option>
            ))}
          </Select>
        </Campo>
      )}
      <Campo id="caso-whatsapp" rotulo="O WhatsApp da loja estava nele?">
        <Select id="caso-whatsapp" className="max-w-52" value={f.whatsappNele} onChange={(e) => mudar({ whatsappNele: e.target.value as SimNaoOuNaoSei })}>
          {WHATSAPP_NELE.map((w) => (
            <option key={w.v} value={w.v}>
              {w.rotulo}
            </option>
          ))}
        </Select>
      </Campo>
    </>
  );
}

/** Quando não há aparelho para o Regem medir, quem conta o que dava para ver é a loja. */
function DoQueVazou({ f, erro, mudar }: DosCampos) {
  return (
    <>
      <Campo id="caso-descricao" rotulo={f.oQue === 'outro' ? 'O que houve, em poucas palavras' : 'Como foi, se quiser contar'} dica="Sem nome de cliente: este texto pode ir ao advogado." erro={erro.descricao}>
        <textarea
          id="caso-descricao"
          className={AREA_DE_TEXTO}
          rows={3}
          maxLength={400}
          value={f.descricao}
          onChange={(e) => mudar({ descricao: e.target.value })}
          {...ligado('caso-descricao', { dica: true, erro: erro.descricao })}
        />
      </Campo>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 text-sm font-semibold">Que dado dava para ver</legend>
        <p className={`text-xs ${texto2}`}>Marque o que souber. O resto dá para dizer depois.</p>
        {GRUPOS.map((g) => (
          <Marca key={g.v} id={`caso-dado-${g.v}`} marcada={f.dados.includes(g.v)} aoMudar={(sim) => mudar({ dados: sim ? [...f.dados, g.v] : f.dados.filter((x) => x !== g.v) })}>
            {g.rotulo}
          </Marca>
        ))}
      </fieldset>
      <Campo id="caso-quantas" rotulo="De quantas pessoas, se souber" erro={erro.quantas}>
        <Input
          id="caso-quantas"
          className="max-w-32"
          inputMode="numeric"
          autoComplete="off"
          value={f.quantas}
          onChange={(e) => mudar({ quantas: soNumeros(e.target.value, 7) })}
          {...ligado('caso-quantas', { erro: erro.quantas })}
        />
      </Campo>
    </>
  );
}
