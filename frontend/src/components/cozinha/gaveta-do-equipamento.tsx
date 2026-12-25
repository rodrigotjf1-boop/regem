'use client';

import { useId, useState } from 'react';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { abrirConserto, apiCozinha, fotoNaTela } from '@/lib/api-cozinha';
import { TOM_DA_FAIXA, TOM_DA_LINHA, emFrase, noCampo, type EquipamentoAberto, type EquipamentoNaTela, type LinhaDeHoje } from '@/lib/cozinha';
import type { EstadoDaFila } from '@/lib/fila-do-aparelho';
import { CampoDoVisor, useGrau } from './campo-do-visor';
import { OQueFoiFeito } from './comida';
import { grauGuardado, quandoFoi } from './fila-guardada';
import { Quadro, RegraComFonte, temPermissao, useEnvio, type OndeSeMede } from './pecas';

// A GAVETA DO EQUIPAMENTO (protótipo `mockups/regem-seguranca-dos-alimentos.html`): como ele está agora, o que conferir, o que foi feito da
// comida, as medidas de hoje e as vezes em que saiu da faixa neste mês. O que ninguém mediu aparece em branco.

export function GavetaDoEquipamento({
  id,
  nome,
  onde,
  fila,
  vez,
  aoMedir,
  aoMudar,
  aoFechar,
}: {
  id: string;
  nome: string;
  onde: OndeSeMede;
  fila: EstadoDaFila;
  /** Muda quando algo foi anotado: a gaveta relê. */
  vez: number;
  aoMedir: (e: EquipamentoNaTela) => void;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const { l, carregar } = useLeitura(() => apiCozinha.equipamento(id), vez, 'Não consegui abrir este equipamento agora.');
  const [corrigindo, setCorrigindo] = useState<LinhaDeHoje | null>(null);
  const [foto, setFoto] = useState<LinhaDeHoje | null>(null);
  const guardadas = fila.itens.filter((m) => m.alvo === 'aparelho' && m.alvoId === id && !m.recusa);
  const d = l.tipo === 'ok' ? l.v : null;
  return (
    <>
      <Gaveta
        titulo={d?.equipamento.nome ?? nome}
        aoFechar={aoFechar}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Voltar
            </Button>
            {d?.ligada && d.emUso && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => aoMedir(d.equipamento)}>
                Anotar a medida
              </Button>
            )}
          </>
        }
      >
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo o equipamento…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <div className="space-y-4">
            <p className={`text-sm ${texto2}`}>{l.v.loja}</p>
            {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
            <Faixa tom={TOM_DA_FAIXA[l.v.topo.tom]} titulo={l.v.topo.titulo}>
              {l.v.topo.texto}
            </Faixa>
            {guardadas.map((m) => (
              <Faixa key={m.id} tom="aviso" titulo={`${grauGuardado(m)}, guardada neste aparelho, ${quandoFoi(m)}`}>
                Sobe sozinha quando a conexão voltar.
              </Faixa>
            ))}
            <Conteudo d={l.v} onde={onde} aoMudar={aoMudar} aoCorrigir={setCorrigindo} aoVerFoto={setFoto} />
          </div>
        )}
      </Gaveta>
      {corrigindo && d && <DialogoCorrigir linha={corrigindo} e={d.equipamento} aoFechar={() => setCorrigindo(null)} aoMudar={aoMudar} />}
      {foto?.foto && <DialogoDaFoto linha={foto} endereco={fotoNaTela(foto.foto)} aoFechar={() => setFoto(null)} />}
    </>
  );
}

function Conteudo({ d, onde, aoMudar, aoCorrigir, aoVerFoto }: { d: EquipamentoAberto; onde: OndeSeMede; aoMudar: () => void; aoCorrigir: (l: LinhaDeHoje) => void; aoVerFoto: (l: LinhaDeHoje) => void }) {
  return (
    <>
      {d.conferir.length > 0 && (
        <Secao titulo="O que conferir">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {d.conferir.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Secao>
      )}
      {d.comida && (
        <Secao titulo="E a comida que estava dentro?">
          <OQueFoiFeito comida={d.comida} de={{ medidaId: d.comida.medidaId }} feito={d.comida.feito} aoMudar={aoMudar} />
        </Secao>
      )}
      {d.conserto && (
        <Secao titulo={d.conserto.titulo}>
          <Conserto conserto={d.conserto} lojaId={onde.loja.id} aoMudar={aoMudar} />
        </Secao>
      )}
      <Secao titulo="Hoje">
        {d.hoje.length ? (
          <ul className="divide-y divide-border">
            {d.hoje.map((x) => (
              <Linha key={x.id} x={x} aoCorrigir={aoCorrigir} aoVerFoto={aoVerFoto} />
            ))}
          </ul>
        ) : (
          <p className="text-sm">Nenhuma medida marcada para hoje.</p>
        )}
      </Secao>
      {d.antes.length > 0 && (
        <Secao titulo="Antes, neste mês">
          <ul className="divide-y divide-border">
            {d.antes.map((x) => (
              <li key={x.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
                <span className="min-w-0 flex-1 basis-52">
                  <b className="block">{x.quando}</b>
                  <span className="block break-words">{x.texto}</span>
                </span>
                <b className="whitespace-nowrap font-mono">{x.grau}</b>
              </li>
            ))}
          </ul>
        </Secao>
      )}
      <Secao titulo="A regra">
        <RegraComFonte regra={d.regra} />
        {d.regra.vem && <p className="break-words text-sm">{d.regra.vem}</p>}
      </Secao>
    </>
  );
}

function Linha({ x, aoCorrigir, aoVerFoto }: { x: LinhaDeHoje; aoCorrigir: (l: LinhaDeHoje) => void; aoVerFoto: (l: LinhaDeHoje) => void }) {
  const qual = `a medida das ${x.hora}`;
  return (
    <li className="py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <b className="font-mono">{x.hora}</b>
        <span className="min-w-0 flex-1 basis-32 break-words">{x.texto}</span>
        {x.grau && <b className="whitespace-nowrap font-mono">{x.grau}</b>}
        {x.rotulo && <Selo tom={TOM_DA_LINHA[x.situacao]}>{x.rotulo}</Selo>}
      </div>
      {x.origem && <p className={`text-xs ${texto2}`}>{x.origem}</p>}
      {x.nota && <p className={`break-words text-xs ${texto2}`}>{x.nota}</p>}
      {(x.foto || x.podeCorrigir) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {x.foto && (
            <Button type="button" size="sm" variant="outline" aria-label={`Ver a foto d${qual}`} onClick={() => aoVerFoto(x)}>
              Ver a foto
            </Button>
          )}
          {x.podeCorrigir && (
            <Button type="button" size="sm" variant="outline" aria-label={`Corrigir ${qual}`} onClick={() => aoCorrigir(x)}>
              Corrigir
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** O pedido nasce em Tarefas › Pedidos de manutenção, com as medidas escritas, na loja do equipamento. Se já há um aberto, não se oferece outro. */
function Conserto({ conserto, lojaId, aoMudar }: { conserto: NonNullable<EquipamentoAberto['conserto']>; lojaId: string; aoMudar: () => void }) {
  const [estado, setEstado] = useState<'parado' | 'abrindo' | 'aberto' | 'duvida'>('parado');
  const [erro, setErro] = useState('');
  async function abrir() {
    setEstado('abrindo');
    setErro('');
    try {
      await abrirConserto(lojaId, conserto.pedido);
      setEstado('aberto');
    } catch (e) {
      // Este pedido não tem chave de repetição: sem resposta, ele pode ter entrado. A gaveta relê, e só a pessoa abre outro.
      const semSaber = e instanceof ApiError && e.status === 0;
      setEstado(semSaber ? 'duvida' : 'parado');
      if (semSaber) aoMudar();
      else setErro(handleApiError(e, 'Não consegui abrir o pedido agora. Tente de novo.'));
    }
  }
  const acompanha = temPermissao('manutencao');
  if (conserto.aberto && estado !== 'aberto')
    return (
      <div className="space-y-2 text-sm">
        <p className="break-words">{conserto.texto}</p>
        <Faixa tom="info" aoVivo={estado === 'duvida'} titulo={conserto.aberto}>
          {acompanha && 'Acompanhe em Tarefas › Pedidos de manutenção.'}
        </Faixa>
      </div>
    );
  return (
    <div className="space-y-2 text-sm">
      <p className="break-words">{conserto.texto}</p>
      {acompanha && (estado === 'parado' || estado === 'abrindo') && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={estado === 'abrindo'} onClick={() => void abrir()}>
          {estado === 'abrindo' ? 'Um instante…' : 'Abrir pedido de manutenção'}
        </Button>
      )}
      {estado === 'aberto' && (
        <Faixa tom="ok" aoVivo titulo="Pedido aberto">
          Acompanhe em Tarefas › Pedidos de manutenção.
        </Faixa>
      )}
      {estado === 'duvida' && (
        <Faixa tom="aviso" aoVivo titulo="Não deu para confirmar">
          O pedido pode ter entrado. Veja em Tarefas › Pedidos de manutenção antes de abrir outro.
        </Faixa>
      )}
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
    </div>
  );
}

function DialogoDaFoto({ linha, endereco, aoFechar }: { linha: LinhaDeHoje; endereco: string; aoFechar: () => void }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <Dialogo
      titulo={`A foto do visor, às ${linha.hora}`}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {falhou ? (
        <Faixa tom="aviso" aoVivo titulo="Não consegui abrir a foto agora">
          Se ela foi tirada na loja sem internet, ainda vai subir.
        </Faixa>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- o endereço é o do armazém de fotos, ou o do servidor da loja
        <img src={endereco} alt={`O visor às ${linha.hora}: ${linha.grau ?? 'sem número'}`} className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-md" onError={() => setFalhou(true)} />
      )}
    </Dialogo>
  );
}

/** Corrigir é uma medida nova, com o motivo: a de antes continua à vista. */
function DialogoCorrigir({ linha, e, aoFechar, aoMudar }: { linha: LinhaDeHoje; e: EquipamentoNaTela; aoFechar: () => void; aoMudar: () => void }) {
  const campoDoMotivo = useId();
  const campo = useGrau(e.tipo);
  const [motivo, setMotivo] = useState('');
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar, perguntou: campo.perguntou });
  const { valor } = campo;
  const igual = valor !== null && valor === linha.valor;
  return (
    <Quadro
      titulo={`Corrigir: ${emFrase(e.nome)}`}
      botao="Corrigir"
      pronto={valor !== null && !igual && motivo.trim().length >= 3}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => apiCozinha.corrigir(linha.id, { id, valor: noCampo(valor!), motivo: motivo.trim(), ...(campo.confirmado ? { confirmado: true as const } : {}) }))}
    >
      <Pares>
        <Par rotulo="Estava escrito">
          <b className="font-mono">{linha.grau}</b>, às {linha.hora}
        </Par>
        <Par rotulo="Tem de ficar">{e.temDeFicar}</Par>
      </Pares>
      <CampoDoVisor campo={campo} rotulo="Quanto o visor marcava?" exemplo={e.exemplo}>
        {igual && <Faixa tom="info">É o mesmo número que já está escrito.</Faixa>}
      </CampoDoVisor>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoMotivo}>Por que corrigir</Label>
        <textarea id={campoDoMotivo} rows={2} maxLength={200} className={AREA_DE_TEXTO} value={motivo} placeholder="Exemplo: li o visor da geladeira do lado" onChange={(ev) => setMotivo(ev.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>A medida de antes continua à vista, com este motivo.</p>
    </Quadro>
  );
}
