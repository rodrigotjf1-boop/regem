'use client';

import { useCallback, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diaBr, type CartaoDaPessoa, type ProtecaoNaTela, type QualRecado, type SaidaNaTela } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { DialogoDoRecado } from './dialogo-do-recado';
import { Faixa, Fontes, LinkDoRegem, Quadro, TopoDeDentro } from './pecas';
import { CampoDoDia, diaCabe, OQueAcontece, QuadroDoEnvio } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// PRAZOS › ANTES DE DESLIGAR (DP-4), só do presidente: uma pessoa e um dia, o que pesa e a conta em estimativa. Sem lista, sem comparação e
// sem sugestão. Cada consulta com um dia fica anotada na trilha, por isso a conta só sai pelo botão. Desligar continua onde sempre foi.

const DESLIGAR = { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' };

type Estado = { tipo: 'nada' } | { tipo: 'lendo' } | { tipo: 'erro'; msg: string; de: { pessoa: string; dia?: string } } | { tipo: 'pronto'; s: SaidaNaTela };

/** "Anotar uma proteção": só a data. Não há campo para o motivo, aqui nem no servidor. */
function DialogoDaProtecao({ pessoa, protecao, aoFechar, aoGravar }: { pessoa: string; protecao: ProtecaoNaTela; aoFechar: () => void; aoGravar: (p: ProtecaoNaTela) => void }) {
  const envio = useEnvio();
  const [p, setP] = useState(protecao);
  const [dia, setDia] = useState(protecao.dialogo.dia?.valor ?? '');
  const campo = p.dialogo.dia;
  const mandar = (ate: string | null) =>
    void envio.mandar(
      { pessoa, ate, versao: p.versao },
      (pedido) => apiPrazos.proteger(pessoa, { ate, versao: p.versao, pedido }),
      (r) => {
        toast.success(ate ? `Proteção anotada até ${diaBr(ate)}.` : 'A data da proteção saiu.');
        aoGravar(r.protecao);
      },
      (e) => {
        const agora = doErro<{ protecao: ProtecaoNaTela }>(e).protecao;
        if (e.code !== 'PROTECAO_MUDOU' || !agora) return false;
        setP(agora);
        setDia(agora.dialogo.dia?.valor ?? '');
        return false;
      },
    );
  return (
    <QuadroDoEnvio titulo={p.dialogo.titulo} confirmar={p.dialogo.confirmar} pronto={!!campo && diaCabe(campo, dia) && dia !== (p.ate ?? '')} envio={envio} aoFechar={aoFechar} aoEnviar={() => mandar(dia)}>
      <OQueAcontece d={p.dialogo} foco={false} />
      {campo && <CampoDoDia id="protecao-dia" campo={campo} valor={dia} aoMudar={setDia} foco />}
      {p.ate && (
        <Button type="button" variant="outline" size="sm" disabled={envio.enviando} onClick={() => mandar(null)}>
          Tirar a data
        </Button>
      )}
    </QuadroDoEnvio>
  );
}

function Conta({ s, aoCompletar }: { s: SaidaNaTela; aoCompletar: (id: string) => void }) {
  if (s.semConta)
    return (
      <Faixa tom={s.semConta.tom} titulo={s.semConta.titulo}>
        <p>{s.semConta.texto}</p>
        {s.semConta.completar && (
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => aoCompletar(s.semConta!.completar!)}>
            Completar os dados
          </Button>
        )}
      </Faixa>
    );
  const c = s.conta;
  if (!c) return null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2" data-conta>
      <Quadro titulo="O que pesa">
        <p className="break-words text-sm">{c.resumo}</p>
        {c.pesa.map((x) => (
          <Faixa key={x.titulo} tom={x.tom} titulo={x.titulo}>
            {x.texto}
          </Faixa>
        ))}
      </Quadro>
      <Quadro titulo="Quanto custa, cerca de">
        {c.semCusto && <Faixa tom="ouro">{c.semCusto}</Faixa>}
        {c.itens.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {c.itens.map((i) => (
              <li key={i.nome} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 first:pt-0">
                <span className="min-w-0 flex-1 basis-44">
                  <span className="block break-words font-semibold">{i.nome}</span>
                  <span className={`block break-words ${texto2}`}>{i.nota}</span>
                </span>
                <span className="whitespace-nowrap font-mono">{i.valor}</span>
              </li>
            ))}
            {c.total && (
              <li className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-base">
                <b>Cerca de</b>
                <b className="whitespace-nowrap font-mono">{c.total}</b>
              </li>
            )}
          </ul>
        )}
        {c.foraDaConta.length > 0 && (
          <div className="text-sm">
            <b className="block">Fora desta conta</b>
            <ul className="list-disc space-y-1 pl-5">
              {c.foraDaConta.map((x) => (
                <li key={x} className="break-words">
                  {x}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className={`break-words text-xs ${texto2}`}>{c.rodape}</p>
      </Quadro>
    </div>
  );
}

export function AntesDeDesligar({ aoVoltar, aoCompletar }: { aoVoltar: () => void; aoCompletar: (id: string) => void }) {
  const equipe = useLeitura<{ pessoas: CartaoDaPessoa[] }>(apiPrazos.pessoasDaSaida, 0, 'Não consegui ler a equipe agora.');
  const [quem, setQuem] = useState('');
  const [dia, setDia] = useState('');
  const [estado, setEstado] = useState<Estado>({ tipo: 'nada' });
  const [protegendo, setProtegendo] = useState(false);
  const [recado, setRecado] = useState<QualRecado | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const abrir = useCallback(
    (pessoa: string, comDia?: string) => {
      setEstado({ tipo: 'lendo' });
      void ler(
        () => apiPrazos.saida(pessoa, comDia),
        (s) => setEstado({ tipo: 'pronto', s }),
        (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui fazer esta conta agora.'), de: { pessoa, dia: e instanceof ApiError && e.code === 'DIA_FORA' ? undefined : comDia } }),
      );
    },
    [ler],
  );
  const escolher = (id: string) => {
    setQuem(id);
    setDia('');
    ler.invalidar();
    if (id) abrir(id);
    else setEstado({ tipo: 'nada' });
  };
  const s = estado.tipo === 'pronto' ? estado.s : null;
  /** A conta que está embaixo é a do dia que está no campo. */
  const daVez = !!s?.dia && s.dia === dia;

  return (
    <div className="space-y-4">
      <TopoDeDentro caminho="Prazos › Antes de desligar" voltar="Voltar aos prazos" aoVoltar={aoVoltar}>
        Quem decide é você. Aqui aparece só a conta da pessoa que você escolheu: o que pesa e quanto custa em cada data. O Regem não compara pessoas e não sugere quem sai. Só o presidente abre, e cada
        consulta fica anotada.
      </TopoDeDentro>
      {equipe.l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando a equipe…
          </p>
          <SkeletonList rows={2} />
        </div>
      )}
      {equipe.l.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={equipe.l.msg} tentar={equipe.carregar} />
        </Card>
      )}
      {equipe.l.tipo === 'ok' && (
        <Quadro titulo="Quem e quando">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="saida-quem">Pessoa</Label>
              <Select id="saida-quem" value={quem} onChange={(e) => escolher(e.target.value)}>
                <option value="">Escolha a pessoa</option>
                {equipe.l.v.pessoas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {[p.nome, p.meta].filter(Boolean).join(', ')}
                  </option>
                ))}
              </Select>
            </div>
            {s && <CampoDoDia id="saida-dia" campo={s.campo} valor={dia} aoMudar={setDia} />}
          </div>
          {s && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" className={BOTAO_DO_PE} disabled={!diaCabe(s.campo, dia) || daVez} onClick={() => abrir(quem, dia)}>
                Ver a conta
              </Button>
              <span className={`min-w-0 flex-1 basis-52 text-xs ${texto2}`}>A consulta fica anotada na Auditoria, só para o presidente.</span>
            </div>
          )}
          {s?.protecao.ate && !s.conta && (
            <Faixa tom="crit" titulo={`Tem proteção até ${diaBr(s.protecao.ate)}`}>
              Confira com a contabilidade ou o advogado antes de decidir.
            </Faixa>
          )}
        </Quadro>
      )}
      <div aria-live="polite" className="space-y-4">
        {estado.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only">Fazendo a conta…</p>
            <SkeletonList rows={3} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <Card className="p-4">
            <Falhou msg={estado.msg} tentar={() => abrir(estado.de.pessoa, estado.de.dia)} />
          </Card>
        )}
        {s && (s.conta || s.semConta) && (
          <>
            {!daVez && <Faixa tom="info">Esta conta é a do dia {diaBr(s.dia!)}. Para o dia que está no campo, toque em &quot;Ver a conta&quot;.</Faixa>}
            <Conta s={s} aoCompletar={aoCompletar} />
          </>
        )}
      </div>
      {s && (
        <div className="flex flex-wrap gap-2">
          {s.comRecado && s.conta && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setRecado({ assunto: 'custo', de: s.pessoa.id, dia: s.dia! })}>
              Pedir a conta certa à contabilidade
            </Button>
          )}
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setProtegendo(true)}>
            {s.protecao.ate ? 'Mudar a proteção' : 'Anotar uma proteção'}
          </Button>
        </div>
      )}
      <p className={`break-words text-sm ${texto2}`}>
        Para desligar, o caminho continua o de hoje: <LinkDoRegem onde={DESLIGAR} /> › Registrar desligamento.
      </p>
      {s && s.fontes.length > 0 && (
        <Card className="p-4">
          <Fontes fontes={s.fontes} />
        </Card>
      )}
      {protegendo && s && (
        <DialogoDaProtecao
          pessoa={s.pessoa.id}
          protecao={s.protecao}
          aoFechar={() => setProtegendo(false)}
          aoGravar={(protecao) => {
            setProtegendo(false);
            // A conta de antes não sabia desta data: ela sai da tela, e a pessoa pede de novo (cada consulta fica anotada).
            setEstado({ tipo: 'pronto', s: { ...s, protecao, dia: null, conta: null, semConta: null, fontes: [] } });
          }}
        />
      )}
      {recado && <DialogoDoRecado q={recado} aoFechar={() => setRecado(null)} />}
    </div>
  );
}
