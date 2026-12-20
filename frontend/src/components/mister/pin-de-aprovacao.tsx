'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { faltaNoPinNovo, soDigitosDoPin } from '@/lib/mister-link';
import { toast } from '@/lib/toast';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

// MISTER › PESSOAS — O PIN SÓ PARA APROVAR (D-AG-63, mig 598). É de quem está logado e só dele: a própria pessoa cria e troca, com a
// senha de acesso dela. O cartão nunca mostra a frase secreta (a tela pode estar aberta para outra pessoa); ela aparece só na hora de
// confirmar um pedido. O servidor confere tudo de novo.

export type MeuPinDeAprovacao = { disponivel: boolean; criadoEm: string | null; trocadoEm: string | null };

const dia = (ts: string) => new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function CartaoDoPinDeAprovacao() {
  const [d, setD] = useState<MeuPinDeAprovacao | null>(null);
  const [erro, setErro] = useState('');
  const [aberta, setAberta] = useState(false);
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    setErro('');
    void leitura(
      () => api.get('/mister/pin-de-aprovacao') as Promise<MeuPinDeAprovacao>,
      setD,
      (e) => setErro(handleApiError(e, 'Não consegui ler agora o seu PIN de aprovação.')),
    );
  }, [leitura]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  return (
    <Card className="p-5" role="region" aria-labelledby="t-pin-de-aprovacao" data-pin-de-aprovacao={d ? (d.criadoEm ? 'criado' : 'sem') : erro ? 'erro' : 'carregando'}>
      <h2 id="t-pin-de-aprovacao" className="font-display text-base font-bold">
        O seu PIN de aprovação
      </h2>
      <p className={`mt-1 max-w-3xl text-sm ${texto2}`}>
        Um PIN que só você conhece, para autorizar pelo Mister o que mexe com dinheiro, cancelamento ou configuração. Você cria aqui e nunca digita no ponto, na cozinha nem no caixa.
      </p>
      {erro ? (
        <div role="alert" className="mt-3 text-sm">
          <p className="break-words">{erro}</p>
          <Button type="button" variant="outline" className="mt-2" onClick={ler}>
            Tentar de novo
          </Button>
        </div>
      ) : !d ? (
        <SkeletonList rows={1} className="mt-3" />
      ) : !d.disponivel ? (
        <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="status">
          O PIN de aprovação ainda não está disponível. Até lá, o Mister pede o PIN do dia a dia pelo link no WhatsApp.
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <p className="min-w-0 flex-1 basis-56 text-sm">
            {d.criadoEm ? (
              <>
                <strong>Criado em {dia(d.criadoEm)}.</strong>
                {d.trocadoEm && d.trocadoEm !== d.criadoEm && <> Trocado em {dia(d.trocadoEm)}.</>} Só ele autoriza pelo Mister.
              </>
            ) : (
              <>
                <strong>Você ainda não criou.</strong> Sem ele, dá para autorizar pelo link que chega no seu WhatsApp, com o PIN do dia a dia; por esta tela, não.
              </>
            )}
          </p>
          <Button type="button" id="t-abrir-pin" variant={d.criadoEm ? 'outline' : 'default'} onClick={() => setAberta(true)}>
            {d.criadoEm ? 'Trocar' : 'Criar o PIN de aprovação'}
          </Button>
        </div>
      )}
      {aberta && (
        <GavetaDoPinDeAprovacao
          jaTem={!!d?.criadoEm}
          aoFechar={() => setAberta(false)}
          aoSalvar={(v) => {
            leitura.invalidar();
            setD(v);
            setAberta(false);
          }}
        />
      )}
    </Card>
  );
}

export function GavetaDoPinDeAprovacao({ jaTem, aoFechar, aoSalvar }: { jaTem: boolean; aoFechar: () => void; aoSalvar: (v: MeuPinDeAprovacao) => void }) {
  const [senha, setSenha] = useState('');
  const [pin, setPin] = useState('');
  const [deNovo, setDeNovo] = useState('');
  const [frase, setFrase] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mascara = useSenhaSemSalvar();
  const falta = faltaNoPinNovo({ senha, pin, deNovo, frase });

  const salvar = async () => {
    if (salvando) return;
    if (falta) return setErro(falta);
    setSalvando(true);
    setErro('');
    try {
      const v = (await api.patch('/mister/pin-de-aprovacao', { senha, pin, frase: frase.trim() })) as MeuPinDeAprovacao;
      toast.success(jaTem ? 'PIN de aprovação trocado.' : 'PIN de aprovação criado. Daqui em diante, é ele que autoriza pelo Mister.');
      aoSalvar(v);
    } catch (e) {
      setErro(handleApiError(e, 'Não deu para salvar agora. Tente de novo.'));
      setSenha('');
    } finally {
      setSalvando(false);
    }
  };

  const numero = 'mt-1 max-w-64 font-mono text-lg tracking-[0.2em]';
  return (
    <Gaveta
      titulo={jaTem ? 'Trocar o PIN de aprovação' : 'Criar o PIN de aprovação'}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="submit" form="f-pin-de-aprovacao" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar o PIN'}
          </Button>
        </>
      }
    >
      <form
        id="f-pin-de-aprovacao"
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <div>
          <Label htmlFor="pa-senha">A sua senha de acesso ao Regem</Label>
          <Input id="pa-senha" {...mascara} className="mt-1" value={senha} onChange={(e) => setSenha(e.target.value)} aria-describedby="pa-senha-nota" data-foco-inicial />
          <p id="pa-senha-nota" className={`mt-1 text-sm ${texto2}`}>
            O computador da loja pode estar aberto para outra pessoa: a senha prova que é você.
          </p>
        </div>
        <div>
          <Label htmlFor="pa-pin">PIN de aprovação novo</Label>
          <Input
            id="pa-pin"
            {...mascara}
            inputMode="numeric"
            className={numero}
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(soDigitosDoPin(e.target.value, 'aprovacao'))}
            aria-describedby="pa-pin-nota"
          />
          <p id="pa-pin-nota" className={`mt-1 text-sm ${texto2}`}>
            De 6 a 8 números, diferente do PIN do ponto e do caixa. Evite sequência, número repetido e data de nascimento.
          </p>
        </div>
        <div>
          <Label htmlFor="pa-de-novo">O mesmo PIN, de novo</Label>
          <Input id="pa-de-novo" {...mascara} inputMode="numeric" className={numero} maxLength={8} value={deNovo} onChange={(e) => setDeNovo(soDigitosDoPin(e.target.value, 'aprovacao'))} />
        </div>
        <div>
          <Label htmlFor="pa-frase">A sua frase secreta</Label>
          <Input id="pa-frase" className="mt-1" maxLength={60} autoComplete="off" value={frase} onChange={(e) => setFrase(e.target.value)} aria-describedby="pa-frase-nota" />
          <p id="pa-frase-nota" className={`mt-1 text-sm ${texto2}`}>
            Duas palavras ou mais, só suas. Ela aparece na página antes de você digitar o PIN. Se um dia a página pedir o PIN e a frase não for a sua, não digite: a página não é do Regem.
          </p>
        </div>
        {erro && (
          <p className="break-words rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm" role="alert">
            {erro}
          </p>
        )}
        <p className={`text-sm ${texto2}`}>Os presidentes recebem um aviso quando um PIN de aprovação é criado ou trocado.</p>
      </form>
    </Gaveta>
  );
}
