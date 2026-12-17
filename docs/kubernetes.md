# kubernetes

a plan, not a build. nothing here is in the repo yet.

k8s is a scheduler for many computers. it replaces `deploy.sh` + compose once there is more than one box.

## should you

- one vm: no. compose is faster to run and read. k8s makes nothing faster on one box.
- it pays the day there are many boxes to schedule.
- what it buys: more boxes, rolling deploys, scale by load, numbers per box.

## the shape

```mermaid
flowchart TB
  browser[browser] -->|https, chat, events, voice setup| lb[one load balancer ip]
  lb --> edge[caddy]
  edge --> api
  edge --> chat
  edge --> events
  edge --> voice
  browser ==>|voice packets, udp 7883| voice
  api --> db[(postgres)]
  api --> redis
  api --> s3
  chat --> redis
  events --> redis
```

everything but voice's packets goes through one ip and one cert.

## what each box becomes

| compose | k8s | copies | note |
|---|---|---|---|
| frontend | Deployment + LoadBalancer Service 80/443 | 2 | Caddyfile is a ConfigMap. the pages are baked into the image by ci. `pages` and its volume go away |
| api | Deployment, HPA on cpu | 2+ | stateless already |
| chat | Deployment, HPA on cpu | 2+ | redis streams already make the pods agree |
| events | Deployment | 2+ | the fan-out goes through redis, like chat |
| voice | Deployment ×1, hostNetwork | 1 | udp 7883 straight in, like now |
| database | managed postgres, or StatefulSet ×1 with a disk | 1 | do not run ha postgres yourself |
| redis | Deployment ×1, no disk | 1 | same as now. presence may vanish on restart, same as now |
| s3 | a real bucket, or StatefulSet ×1 with a disk | 1 | `S3_ENDPOINT` already takes a url |
| certs | cert-manager self-signed issuer, or the same openssl Job | — | one cert, on caddy |

## deploys

- api, chat, events, caddy: rolling update. zero downtime. nothing to do.
- images come from ci (github actions → ghcr), tagged by commit. the server never compiles rust again. deploy is a tag change. rollback is `kubectl rollout undo`.

```mermaid
flowchart LR
  push[git push] --> ci[ci builds 3 images]
  ci --> reg[ghcr]
  reg --> k[kubectl set image]
  k --> roll[one pod at a time]
```

## scale by load

- chat and api: HPA on cpu. done.
- numbers per pod. you cannot tune what you cannot see. `kube-prometheus-stack` gives grafana for free.

## code changes first

small, and all of them help on compose too.

1. chat: `/metrics` in prometheus text.
2. ci: build and push the three images. `deploy.sh --pull` can pull them instead of building, today, before any k8s.

## layout

```
k8s/
  base/             every object. no ips, no counts
  overlays/vm/      k3s on the one vm. one of everything. caddy on hostPort 80/443
  overlays/cloud/   doks. load balancer. node pools. managed postgres
```

`kubectl apply -k k8s/overlays/vm`. `deploy.sh` shrinks to twenty lines.

## steps

0. the code changes above, still on compose. `./scripts/test.sh` keeps passing.
1. k3s on the vm you have. same one box, everything as pods. learn kubectl. nothing new to pay for. (k3s is one binary. turn its traefik off; caddy stays the edge.)
2. doks, or more vms as k3s agents. pools, autoscaler, grafana.

## cost, rough, digitalocean

- today: one vm.
- step 1: the same vm.
- step 2: control plane free. three small nodes from ~$36/mo. load balancer $12/mo. managed postgres from $15/mo. ghcr free.

## what it will not do

- nat traversal. there is still no turn. strict wifi still cannot join a voice call. unrelated to k8s.
- the https warning. a $10 domain + cert-manager + let's encrypt removes it, on compose or on k8s.
