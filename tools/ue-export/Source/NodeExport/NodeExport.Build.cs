using UnrealBuildTool;

public class NodeExport : ModuleRules
{
	public NodeExport(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivateDependencyModuleNames.AddRange(new string[] {
			"Core", "CoreUObject", "Engine", "UnrealEd", "BlueprintGraph", "MaterialEditor", "Json", "UMG", "UMGEditor", "Slate", "SlateCore" });
	}
}
