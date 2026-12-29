'use client';

import { useState } from 'react';
import { apiDados } from '@/lib/api-dados-da-loja';
import { emailValido, telefoneValido } from '@/lib/br';
import type { ContatoDoAdvogado } from '@/lib/casos-da-loja';
import { telefoneNaTela } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Campo, ligado, Quadro, recadoDoPe, useEnvio, useTentativa } from './pecas';

// QUEM AJUDA A DECIDIR um caso de vazamento: o mesmo advogado de Vencimentos, no mesmo cadastro. É para esse contato que o caso vai, e por isso mudar pede
// o PIN de aprovação.

const TITULO = 'Quem ajuda a decidir';

export function DialogoDoContato({ antes, aoSalvar, aoFechar }: { /** Por que a pessoa caiu aqui, quando não foi ela que pediu. */ antes?: string; aoSalvar: (c: ContatoDoAdvogado) => void; aoFechar: () => void }) {
  const leitura = useLeitura<ContatoDoAdvogado>(() => apiDados.advogado(), 'advogado');
  if (leitura.dados) return <OContato contato={leitura.dados} antes={antes} aoSalvar={aoSalvar} aoFechar={aoFechar} />;
  return (
    <Dialogo
      titulo={TITULO}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <Parte leitura={leitura} oQue="o contato">
        {() => null}
      </Parte>
    </Dialogo>
  );
}

type CampoDoContato = 'escritorio' | 'whatsapp' | 'email';

function OContato({ contato, antes, aoSalvar, aoFechar }: { contato: ContatoDoAdvogado; antes?: string; aoSalvar: (c: ContatoDoAdvogado) => void; aoFechar: () => void }) {
  const p = usePin(apiDados.pin);
  // Se o contato mudou por outra tela, o diálogo fecha com o motivo: quem abre de novo vê o de agora.
  const envio = useEnvio({ aoFechar, aoMudar: () => undefined }, p);
  const { formulario, tentou, tentar } = useTentativa();
  const [inicio] = useState({ escritorio: contato.escritorio ?? '', whatsapp: telefoneNaTela(contato.whatsapp), email: contato.email ?? '' });
  const [f, setF] = useState(inicio);
  const mudar = (campo: CampoDoContato) => (e: React.ChangeEvent<HTMLInputElement>) => setF((a) => ({ ...a, [campo]: e.target.value }));

  const [escritorio, whatsapp, email] = [f.escritorio.trim(), f.whatsapp.trim(), f.email.trim()];
  const falta: Partial<Record<CampoDoContato, string>> = {};
  if (escritorio.length === 1) falta.escritorio = 'Escreva o nome inteiro.';
  // O número que já estava no cadastro passa como está, mesmo num formato que esta tela não reconhece.
  if (whatsapp && whatsapp !== inicio.whatsapp && !telefoneValido(whatsapp)) falta.whatsapp = 'Escreva com o DDD.';
  if (email && !emailValido(email)) falta.email = 'Confira o e-mail.';
  if (!whatsapp && !email) falta.whatsapp = 'Escreva o WhatsApp ou o e-mail.';
  const erro = tentou ? falta : {};
  const mudou = (['escritorio', 'whatsapp', 'email'] as const).some((c) => f[c].trim() !== inicio[c]);
  const guardar = () => {
    if (!mudou || !p.completo || p.travado) return;
    tentar();
    if (Object.keys(falta).length) return;
    void envio.mandar(
      () => apiDados.salvarAdvogado({ escritorio: escritorio || null, whatsapp: whatsapp || null, email: email || null, visto: contato.visto, pin: p.pin }),
      (r) => {
        toast.success('Contato guardado.');
        aoSalvar(r);
      },
    );
  };
  const id = 'dados-advogado';
  return (
    <Quadro
      titulo={TITULO}
      botao="Guardar"
      pronto={mudou && p.completo && !p.travado}
      envio={{ enviando: envio.enviando, erro: recadoDoPe(erro, envio.erro) }}
      p={p}
      aoFechar={aoFechar}
      aoEnviar={guardar}
    >
      {antes && <p>{antes}</p>}
      <form ref={formulario} noValidate className="space-y-4" onSubmit={(e) => e.preventDefault()}>
        <Campo id={`${id}-nome`} rotulo="Nome ou escritório" erro={erro.escritorio}>
          <Input id={`${id}-nome`} value={f.escritorio} maxLength={80} autoComplete="off" onChange={mudar('escritorio')} {...ligado(`${id}-nome`, { erro: erro.escritorio })} />
        </Campo>
        <Campo id={`${id}-whatsapp`} rotulo="WhatsApp" dica="Com o DDD." erro={erro.whatsapp}>
          <Input
            id={`${id}-whatsapp`}
            type="tel"
            inputMode="tel"
            className="max-w-64"
            value={f.whatsapp}
            maxLength={30}
            autoComplete="off"
            onChange={mudar('whatsapp')}
            {...ligado(`${id}-whatsapp`, { dica: true, erro: erro.whatsapp })}
          />
        </Campo>
        <Campo id={`${id}-email`} rotulo="E-mail" erro={erro.email}>
          <Input id={`${id}-email`} type="email" inputMode="email" value={f.email} maxLength={160} autoComplete="off" onChange={mudar('email')} {...ligado(`${id}-email`, { erro: erro.email })} />
        </Campo>
      </form>
      <p className={`text-xs ${texto2}`}>É o mesmo contato usado em Vencimentos. O caso só vai para ele, e por isso mudar pede o PIN.</p>
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Mudar o contato" aoConfirmar={guardar} />
    </Quadro>
  );
}
