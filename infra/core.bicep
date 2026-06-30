// Core platform for the ARD Catalog server.
// Provisions: Log Analytics workspace, Azure Container Registry,
// a user-assigned managed identity (with AcrPull), and a Container Apps
// managed environment wired to Log Analytics. Deployed first by the workflow;
// outputs feed the image build and app.bicep deployment.

targetScope = 'resourceGroup'

@description('Azure region for all resources.')
param location string = resourceGroup().location

@description('Short prefix used to name resources.')
@minLength(2)
@maxLength(12)
param namePrefix string = 'ard'

@description('Tags applied to all resources.')
param tags object = {
  workload: 'ard-catalog'
  managedBy: 'bicep'
}

var suffix = uniqueString(resourceGroup().id)
var logAnalyticsName = '${namePrefix}-law-${suffix}'
var acrName = toLower('${namePrefix}acr${suffix}')
var environmentName = '${namePrefix}-env-${suffix}'
var identityName = '${namePrefix}-id-${suffix}'

var acrPullRoleId = subscriptionResourceId(
  'Microsoft.Authorization/roleDefinitions',
  '7f951dda-4ed3-4680-a7ca-43fe172d538d'
)

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
    features: {
      enableLogAccessUsingOnlyResourcePermissions: true
    }
  }
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  tags: tags
  sku: {
    name: 'Basic'
  }
  properties: {
    adminUserEnabled: false
  }
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
  tags: tags
}

// Allow the managed identity to pull images from the registry.
resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, acrPullRoleId)
  scope: registry
  properties: {
    roleDefinitionId: acrPullRoleId
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: environmentName
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

output acrName string = registry.name
output acrLoginServer string = registry.properties.loginServer
output environmentId string = environment.id
output identityId string = identity.id
output identityClientId string = identity.properties.clientId
output logAnalyticsWorkspaceId string = logAnalytics.id
output logAnalyticsCustomerId string = logAnalytics.properties.customerId
