'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { falhaDePassagem, useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/vencimentos/pecas';
import { mensagemDoErro } from '@/components/vencimentos/partes';
import { apiAfastamento, MAIOR_AFASTAMENTO, quantosDias, type PedidoDeAfastamento, type PreviaDoAfastamento } from '@/lib/api-afastamento';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

// ANOTAR UM AFASTAMENTO (LD-9; protótipo `mockups/regem-leitor-de-documentos.html`, aba "Exame e atestado"): quem, o primeiro dia e
// quantos dias. A volta, a soma dos 60 dias e os dias que o ponto abona são contas do servidor, refeitas a cada mudança; só a resposta
// da última pergunta entra na tela (V64), e só se anota o que está à vista. Como não dá para desfazer, a confirmação repete o nome, os
// dias e a soma antes de gravar.

const ESPERA_MS = 400;
const chaveDe = (p: PedidoDeAfastamento) => `${p.colaboradorId}|${p.primeiroDia}|${p.dias}`;
const emDias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`);

type Conta = { chave: string; previa: PreviaDoAfastamento | null; erro: { mensagem: string; tentar: boolean } | null };

export function GavetaDoAfastamento({ aoFechar, aoAnotar }: { aoFechar: () => void; aoAnotar: (colaboradorId: string) => void }) {
  const id = useId();
  const [recarga, setRecarga] = useState(0);
  const equipe = useLeitura(() => apiAfastamento.pessoas(), 'pessoas', true, recarga);
  const [quem, setQuem] = useState('');
  const [dia, setDia] = useState(() => hojeNaLoja());
  const [dias, setDias] = useState('');
  const [conta, setConta] = useState<Conta | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [confirmar, setConfirmar] = useState<PreviaDoAfastamento | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const quantos = quantosDias(dias);
  const pedido: PedidoDeAfastamento | null = quem && dia && quantos ? { colaboradorId: quem, primeiroDia: dia, dias: quantos } : null;
  useEffect(() => {
    ler.invalidar();
    if (!quem || !dia || !quantos) return;
    const p = { colaboradorId: quem, primeiroDia: dia, dias: quantos };
    const espera = setTimeout(
      () =>
        void ler(
          () => apiAfastamento.previa(p),
          (previa) => setConta({ chave: chaveDe(p), previa, erro: null }),
          (e) => setConta({ chave: chaveDe(p), previa: null, erro: { mensagem: mensagemDoErro(e, 'Não consegui fazer a conta agora.'), tentar: falhaDePassagem(e) } }),
        ),
      ESPERA_MS,
    );
    return () => clearTimeout(espera);
  }, [ler, quem, dia, quantos, tentativa]);
  const refazer = () => {
    setConta(null);
    setTentativa((n) => n + 1);
  };

  // A conta de outra pessoa ou de outros dias não vale para o que está na tela.
  const feita = pedido && conta?.chave === chaveDe(pedido) ? conta : null;
  const previa = feita?.previa ?? null;
  const falta = !!previa?.ponto.abonar.length;
  const pode = !!previa?.podeAnotar && (!previa.jaAnotado || falta);
  const pessoas = equipe.dados?.pessoas ?? [];
  const comALoja = new Set(pessoas.map((p) => p.loja)).size > 1;

  const anotar = async () => {
    if (!confirmar || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await apiAfastamento.anotar({ colaboradorId: confirmar.colaboradorId, primeiroDia: confirmar.primeiroDia, dias: confirmar.dias });
      toast.success(r.aviso);
      aoAnotar(r.colaboradorId);
    } catch (e) {
      const mensagem = mensagemDoErro(e, 'Não deu para anotar agora. Tente de novo.');
      // Sem resposta, o mesmo pedido pode ir de novo: o servidor não anota duas vezes. Recusado, a conta volta de lá.
      if (falhaDePassagem(e)) setErro(mensagem);
      else {
        toast.error(mensagem);
        setConfirmar(null);
        refazer();
      }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Gaveta
      titulo="Anotar um afastamento"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={!pode}
            onClick={() => {
              setErro(null);
              setConfirmar(previa);
            }}
          >
            {previa?.jaAnotado && falta ? 'Abonar o que falta' : 'Anotar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor={`${id}-quem`}>Quem</Label>
          <Select id={`${id}-quem`} value={quem} data-foco-inicial onChange={(e) => setQuem(e.target.value)}>
            <option value="">{equipe.dados ? 'Escolha a pessoa' : equipe.erro || equipe.semAcesso ? 'Não consegui ler a equipe' : 'Carregando a equipe…'}</option>
            {pessoas.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.nome, p.funcao, comALoja && p.loja].filter(Boolean).join(' · ')}
              </option>
            ))}
          </Select>
          {(equipe.erro || equipe.semAcesso) && (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 break-words">Não consegui ler a equipe. {equipe.erro}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setRecarga((n) => n + 1)}>
                Tentar de novo
              </Button>
            </p>
          )}
          {equipe.dados && !pessoas.length && <p className="text-sm">Nenhuma pessoa cadastrada nesta loja.</p>}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${id}-dia`}>Primeiro dia</Label>
            <Input id={`${id}-dia`} type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-dias`}>Quantos dias</Label>
            <Input id={`${id}-dias`} inputMode="numeric" autoComplete="off" maxLength={3} value={dias} onChange={(e) => setDias(e.target.value)} />
          </div>
        </div>

        {!pedido ? (
          <Faixa tom="info" titulo={quem ? 'Falta o dia ou a quantidade' : 'Escolha a pessoa, o primeiro dia e quantos dias'}>
            Digite de 1 a {MAIOR_AFASTAMENTO} dias.
          </Faixa>
        ) : feita?.erro ? (
          <div className="space-y-2">
            <Faixa tom="aviso" titulo="Não deu para fazer a conta">
              {feita.erro.mensagem}
            </Faixa>
            {feita.erro.tentar && (
              <Button type="button" variant="outline" onClick={refazer}>
                Tentar de novo
              </Button>
            )}
          </div>
        ) : !previa ? (
          <Faixa tom="neutro" titulo="Fazendo a conta…" />
        ) : !previa.podeAnotar ? (
          <Faixa tom="aviso" titulo="Já tem um afastamento nesses dias">
            {previa.motivo}
          </Faixa>
        ) : (
          <>
            {previa.jaAnotado && (
              <Faixa tom="neutro" titulo="Este afastamento já está anotado">
                {falta ? 'Entrou dia novo na escala depois: falta abonar.' : 'Nada a mudar.'}
              </Faixa>
            )}
            <Faixa tom={previa.passaDe15 ? 'aviso' : 'ok'} titulo={previa.titulo}>
              {previa.texto}
            </Faixa>
            <p className="break-words text-sm">{previa.ponto.texto}</p>
          </>
        )}
        <p className={`text-sm ${texto2}`}>Não escreva o motivo nem a doença. Não mande a foto do papel.</p>
      </div>

      {confirmar && (
        <Dialogo
          titulo={confirmar.jaAnotado ? `Abonar o que falta de ${confirmar.nome}?` : `Anotar ${emDias(confirmar.dias)} de ${confirmar.nome}?`}
          alerta
          fecharNoFundo={false}
          aoFechar={() => {
            if (!enviando) setConfirmar(null);
          }}
          rodape={
            <>
              <Button type="button" variant="outline" disabled={enviando} onClick={() => setConfirmar(null)}>
                Voltar
              </Button>
              <Button type="button" disabled={enviando} onClick={() => void anotar()}>
                {enviando ? 'Anotando…' : confirmar.jaAnotado ? 'Abonar' : 'Anotar'}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="break-words">{confirmar.texto}</p>
            <p className="break-words">{confirmar.ponto.texto}</p>
            <p className="font-semibold">Confira a pessoa e os dias: depois de anotar, não dá para desfazer pela tela.</p>
            {erro && (
              <p role="alert" className="break-words font-semibold">
                {erro}
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </Gaveta>
  );
}
