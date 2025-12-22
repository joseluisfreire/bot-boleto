
# bot-boleto v0.0.1 alpha

Na pasta do projeto, salve:

package.json (config).

index.js (código do bot).

Dockerfile (imagem Alpine).

# Rode para criar a imagem
```bash
npm install \
docker build -t bot-boleto:v0.0.1 .
```
# Suba o container (as variáveis de ambiente "-e MKAUTH_" DEVEM ser substituidas conforme intalação do Mk-auth)
```bash
docker run -d \
  --name bot-boleto \
  -p 3000:3000 \
  -e MKAUTH_BASE_URL="https://www.seu-mk-auth.com.br/api" \
  -e MKAUTH_CLIENT_ID="Client_Id_98232d775a57a5a743894a9e5a801fc3" \
  -e MKAUTH_CLIENT_SECRET="Client_Secret_aae69ea7b6f401ba59b1c824ca34d081ca56c597" \
  bot-boleto:v0.0.1
```
# O bot estará escutando no endpoint: `http://seu-ip:3000/webhook/evolution` confirma se subiu:
```bash
ss -ltnp |grep 3000
```
# ou
```bash
netstat -an |grep 3000
```
# comandos para validação (onde "boleto" é o trigger do bot, que solicita o cpf/cnpj "06935203552" e qdo informado retorna os titulos vencidos e em aberto.

```bash
curl -X POST http://localhost:3000/webhook/evolution \
  -H "Content-Type: application/json" \
  -d '{"data":{"from":"5511999999999","message":{"text":"boleto"}}}'
```

```bash
curl -X POST http://localhost:3000/webhook/evolution \
  -H "Content-Type: application/json" \
  -d '{"data":{"from":"5511999999999","message":{"text":"06935203552"}}}'
```

# após a validação, basta habilitar e setar o webhook da evolution api apontando para esse endpoint.
# o endpoint Titulo.api do MK-AUTH precisa OBRIGATORIAMENTE estar habilitado em GET.
