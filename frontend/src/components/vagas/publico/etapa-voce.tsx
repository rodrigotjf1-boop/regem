'use client';

import { mascaraTelefone } from '@/lib/br';
import { Escolhas, Grupo, Texto } from './campos';
import type { PropsEtapa } from './tipos';

// Etapa 1 — Sobre você: nome, "18 anos ou mais?", WhatsApp e e-mail (opcional). CI-14 (frente 1 da contratação): a ficha não
// pede o nascimento nem o sexo — a data de nascimento chega só na admissão, pelo link seguro. A resposta "Não" não barra o
// envio (quem decide é a loja; a vaga da noite trava na decisão, CI-17).
export function EtapaVoce({ f, muda, erros }: PropsEtapa) {
  return (
    <>
      <Grupo campo="nome" erros={erros}>
        <Texto id="vg-nome" rotulo="Nome completo" valor={f.nome} aoMudar={(v) => muda('nome', v)} auto="name" max={120} placeholder="Seu nome e sobrenome" />
      </Grupo>
      <Grupo campo="maior_de_18" erros={erros}>
        <span className="vg-perg">Você tem 18 anos ou mais?</span>
        <Escolhas
          rotulo="Você tem 18 anos ou mais?"
          opcoes={[
            { v: 'sim', rotulo: 'Sim' },
            { v: 'nao', rotulo: 'Não' },
          ]}
          valor={f.maior_de_18}
          aoMudar={(v) => muda('maior_de_18', v)}
        />
        {f.maior_de_18 === 'nao' && (
          <p className="vg-nota">Pode mandar a ficha. Pela lei, quem tem menos de 18 anos não trabalha depois das 22h: quem decide a vaga é a loja.</p>
        )}
      </Grupo>
      <Grupo campo="whatsapp" erros={erros}>
        <Texto
          id="vg-zap"
          rotulo="WhatsApp para contato"
          tipo="tel"
          modo="tel"
          auto="tel"
          valor={f.whatsapp}
          aoMudar={(v) => muda('whatsapp', mascaraTelefone(v))}
          placeholder="(21) 9XXXX-XXXX"
        />
        <p className="vg-dica">É por aqui que a gerência fala com você.</p>
      </Grupo>
      <Grupo campo="email" erros={erros}>
        <Texto id="vg-email" rotulo="E-mail" opcional tipo="email" modo="email" auto="email" max={160} valor={f.email} aoMudar={(v) => muda('email', v)} placeholder="seuemail@exemplo.com" />
      </Grupo>
    </>
  );
}
