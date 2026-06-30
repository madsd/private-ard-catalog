// The ARD Catalog Container App.
// Deployed after the image is built/pushed, so it references a concrete image
// digest/tag. Uses the user-assigned identity from core.bicep to pull from ACR.
// Pinned to a single replica so the in-app dashboard's in-memory counters stay
// coherent; Log Analytics holds the durable cross-replica record.

targetScope = 'resourceGroup'

@description('Azure region.')
param location string = resourceGroup().location

@description('Container App name.')
param appName string = 'ard-catalog'

@description('Resource ID of the Container Apps managed environment.')
param environmentId string

@description('Resource ID of the user-assigned managed identity with AcrPull.')
param identityId string

@description('ACR login server, e.g. ardacrxxxx.azurecr.io.')
param registryServer string

@description('Fully-qualified container image reference (server/repo:tag).')
param containerImage string

@description('Tags applied to the Container App.')
param tags object = {
  workload: 'ard-catalog'
  managedBy: 'bicep'
}

@description('''
Minimum replica count. Defaults to 1 so the in-app dashboard's in-memory
counters stay coherent. Set to 0 for true serverless scale-to-zero on the
Consumption plan (the lightweight/"express" option) — note that idle scale-down
resets the in-memory dashboard and adds cold-start latency; Log Analytics
remains the durable record of usage.
''')
@minValue(0)
@maxValue(30)
param minReplicas int = 1

@description('Maximum replica count. Keep at 1 to guarantee coherent dashboard counters; raise it (with minReplicas 0) for elastic serverless scaling.')
@minValue(1)
@maxValue(30)
param maxReplicas int = 1

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    environmentId: environmentId
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: registryServer
          identity: identityId
        }
      ]
    }
    template: {
      containers: [
        {
          name: appName
          image: containerImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'PORT'
              value: '8080'
            }
            {
              name: 'NODE_ENV'
              value: 'production'
            }
          ]
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/health'
                port: 8080
              }
              initialDelaySeconds: 5
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/health'
                port: 8080
              }
              initialDelaySeconds: 3
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
      }
    }
  }
}

output fqdn string = app.properties.configuration.ingress.fqdn
output appUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
output dashboardUrl string = 'https://${app.properties.configuration.ingress.fqdn}/dashboard'
output catalogUrl string = 'https://${app.properties.configuration.ingress.fqdn}/.well-known/ai-catalog.json'
