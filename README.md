# Retoma

Sistema em português para empresas que vendem por orçamento: climatização, vidraçaria, marcenaria, energia solar, reformas e manutenção.

O cliente recebe um link no WhatsApp, abre no celular e aprova ou recusa. A empresa vê quem abriu e recebe, todo dia, a lista de quem precisa chamar de novo.

![Painel do Retoma com a lista de quem chamar hoje](docs/painel.png)

## Teste agora

https://thundergog0101.github.io/retoma/

A versão de teste é grátis, funciona sem cadastro e guarda os dados só no aparelho. Ela não mostra quem abriu o link; a resposta do cliente chega pelo WhatsApp da empresa.

## O que faz

- Orçamento com itens, desconto e validade
- Link para o cliente aprovar ou recusar, sem baixar nada
- Registro de quando o cliente abriu o link
- Fila "Chamar hoje", com a mensagem do WhatsApp pronta
- Retorno à fila depois de 2, 3 e 5 dias sem resposta
- Instalação na tela inicial do iPhone e do Android

O Retoma não envia mensagens sozinho, não emite nota fiscal e não recebe pagamentos.

## Rodar no seu computador

Precisa do Node.js 24 ou mais novo. Não há outras dependências.

```
npm start
```

Abra http://localhost:3000. Para rodar os testes: `npm test`.

`npm run paginas` gera a versão de teste na pasta `docs/`.

## Colocar no ar

Rode um único processo, com HTTPS e disco permanente. Copie as variáveis de `.env.example` para a sua hospedagem.

Tarefas do administrador:

```
node admin.js listar
node admin.js ativar cliente@email.com 30
node admin.js senha cliente@email.com
node admin.js excluir cliente@email.com
node admin.js backup
```

Faça backup todos os dias e guarde uma cópia fora do servidor.

## Instalar no iPhone

Abra o endereço do sistema no Safari, toque em Compartilhar e escolha Adicionar à Tela de Início.

## Direitos

O código está aberto para consulta. Todos os direitos são reservados: uso comercial e cópia dependem de autorização.
