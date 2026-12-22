#include "PasteCheckCommandlet.h"

#include "Blueprint/UserWidget.h"
#include "Blueprint/WidgetBlueprintGeneratedClass.h"
#include "Blueprint/WidgetTree.h"
#include "Components/Button.h"
#include "Components/CanvasPanel.h"
#include "Components/CanvasPanelSlot.h"
#include "Components/Image.h"
#include "Components/PanelWidget.h"
#include "Components/TextBlock.h"
#include "Dom/JsonObject.h"
#include "EdGraph/EdGraph.h"
#include "EdGraphSchema_K2.h"
#include "EdGraphUtilities.h"
#include "Engine/Blueprint.h"
#include "Engine/BlueprintGeneratedClass.h"
#include "GameFramework/Actor.h"
#include "Kismet2/BlueprintEditorUtils.h"
#include "Kismet2/CompilerResultsLog.h"
#include "Kismet2/KismetEditorUtilities.h"
#include "MaterialGraph/MaterialGraph.h"
#include "MaterialGraph/MaterialGraphNode.h"
#include "MaterialGraph/MaterialGraphNode_Comment.h"
#include "MaterialGraph/MaterialGraphSchema.h"
#include "Materials/Material.h"
#include "Materials/MaterialExpression.h"
#include "Materials/MaterialExpressionComment.h"
#include "Misc/FileHelper.h"
#include "Serialization/JsonSerializer.h"
#include "WidgetBlueprint.h"
#include "WidgetBlueprintEditorUtils.h"

namespace
{
	using FObject = TSharedRef<FJsonObject>;
	using FValues = TArray<TSharedPtr<FJsonValue>>;

	TSharedPtr<FJsonValue> Value(const FObject& Object) { return MakeShared<FJsonValueObject>(Object); }
	TSharedPtr<FJsonValue> Value(const FString& Text) { return MakeShared<FJsonValueString>(Text); }

	FString Field(const TSharedPtr<FJsonObject>& Object, const TCHAR* Name)
	{
		FString Result;
		Object->TryGetStringField(Name, Result);
		return Result;
	}

	FObject Describe(const UEdGraphNode* Node)
	{
		FObject Result = MakeShared<FJsonObject>();
		Result->SetStringField(TEXT("name"), Node->GetName());
		Result->SetStringField(TEXT("class"), Node->GetClass()->GetName());
		Result->SetStringField(TEXT("title"), Node->GetNodeTitle(ENodeTitleType::ListView).ToString());
		if (Node->bHasCompilerMessage) Result->SetStringField(TEXT("message"), Node->ErrorMsg);
		if (const UEdGraphNode_Comment* Comment = Cast<UEdGraphNode_Comment>(Node)) Result->SetStringField(TEXT("comment"), Comment->NodeComment);
		FValues Pins;
		for (const UEdGraphPin* Pin : Node->Pins)
		{
			FObject Entry = MakeShared<FJsonObject>();
			Entry->SetStringField(TEXT("name"), Pin->PinName.ToString());
			Entry->SetBoolField(TEXT("output"), Pin->Direction == EGPD_Output);
			Entry->SetStringField(TEXT("category"), Pin->PinType.PinCategory.ToString());
			Entry->SetStringField(TEXT("value"), Pin->DefaultValue);
			Entry->SetBoolField(TEXT("orphaned"), Pin->bOrphanedPin);
			FValues Links;
			for (const UEdGraphPin* Other : Pin->LinkedTo)
			{
				Links.Add(Value(Other->GetOwningNode()->GetName() + TEXT(".") + Other->PinName.ToString()));
			}
			Entry->SetArrayField(TEXT("links"), Links);
			Pins.Add(Value(Entry));
		}
		Result->SetArrayField(TEXT("pins"), Pins);
		return Result;
	}

	void Paste(UEdGraph* Graph, const FString& Text, const FObject& Result, TSet<UEdGraphNode*>& Pasted)
	{
		const bool bCan = FEdGraphUtilities::CanImportNodesFromText(Graph, Text);
		Result->SetBoolField(TEXT("canImport"), bCan);
		if (bCan) FEdGraphUtilities::ImportNodesFromText(Graph, Text, Pasted);
	}

	void Compile(UBlueprint* Blueprint, const FObject& Result)
	{
		FCompilerResultsLog Log;
		Log.bSilentMode = true;
		FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::SkipGarbageCollection, &Log);
		FValues Messages;
		for (const TSharedRef<FTokenizedMessage>& Message : Log.Messages)
		{
			if (Message->GetSeverity() == EMessageSeverity::Info) continue;
			const FString Kind = Message->GetSeverity() == EMessageSeverity::Error ? TEXT("error: ") : TEXT("warning: ");
			Messages.Add(Value(Kind + Message->ToText().ToString()));
		}
		Result->SetArrayField(TEXT("compile"), Messages);
	}

	UBlueprint* MakeBlueprint(bool bWidget)
	{
		static int32 Count = 0;
		const FString Name = FString::Printf(TEXT("PasteCheckBP_%d"), Count++);
		UPackage* Package = CreatePackage(*(TEXT("/Temp/") + Name));
		return FKismetEditorUtilities::CreateBlueprint(bWidget ? UUserWidget::StaticClass() : AActor::StaticClass(), Package, *Name, BPTYPE_Normal,
			bWidget ? UWidgetBlueprint::StaticClass() : UBlueprint::StaticClass(),
			bWidget ? UWidgetBlueprintGeneratedClass::StaticClass() : UBlueprintGeneratedClass::StaticClass());
	}

	/** What the Designer does with a paste into an empty hierarchy, without its window. */
	void PasteWidgets(UWidgetBlueprint* Blueprint, const FString& Text)
	{
		TSet<UWidget*> Pasted;
		TMap<FName, UWidgetSlotPair*> SlotData;
		FWidgetBlueprintEditorUtils::ImportWidgetsFromText(Blueprint, Text, Pasted, SlotData);
		TArray<UWidget*> Roots;
		for (UWidget* Widget : Pasted)
		{
			Blueprint->OnVariableAdded(Widget->GetFName());
			if (!Widget->GetParent()) Roots.Add(Widget);
		}
		if (Roots.Num() == 1)
		{
			Blueprint->WidgetTree->RootWidget = Roots[0];
		}
		else if (Roots.Num() > 1)
		{
			UCanvasPanel* Canvas = Blueprint->WidgetTree->ConstructWidget<UCanvasPanel>(UCanvasPanel::StaticClass());
			Blueprint->WidgetTree->RootWidget = Canvas;
			Blueprint->OnVariableAdded(Canvas->GetFName());
			for (UWidget* Widget : Roots) Canvas->AddChild(Widget);
		}
		FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified(Blueprint);
	}

	FValues DescribeWidgets(UWidgetBlueprint* Blueprint)
	{
		FValues Result;
		TArray<UWidget*> Widgets;
		Blueprint->WidgetTree->GetAllWidgets(Widgets);
		for (UWidget* Widget : Widgets)
		{
			FObject Entry = MakeShared<FJsonObject>();
			Entry->SetStringField(TEXT("name"), Widget->GetName());
			Entry->SetStringField(TEXT("class"), Widget->GetClass()->GetName());
			Entry->SetStringField(TEXT("parent"), Widget->GetParent() ? Widget->GetParent()->GetName() : FString());
			Entry->SetBoolField(TEXT("variable"), Widget->bIsVariable);
			if (Widget->Slot)
			{
				TMap<FName, FString> Properties;
				FWidgetBlueprintEditorUtils::ExportPropertiesToText(Widget->Slot, Properties);
				FObject Slot = MakeShared<FJsonObject>();
				for (const TPair<FName, FString>& Property : Properties) Slot->SetStringField(Property.Key.ToString(), Property.Value);
				Entry->SetObjectField(TEXT("slot"), Slot);
			}
			if (const UImage* Image = Cast<UImage>(Widget))
			{
				const FVector2D Size = Image->GetBrush().GetImageSize();
				Entry->SetStringField(TEXT("imageSize"), FString::Printf(TEXT("%g,%g"), Size.X, Size.Y));
			}
			Result.Add(Value(Entry));
		}
		return Result;
	}

	/** A Designer copy as Unreal itself writes it, so the site is tried on real text and not on our idea of it. */
	FString SampleCopy()
	{
		UWidgetBlueprint* Blueprint = CastChecked<UWidgetBlueprint>(MakeBlueprint(true));
		UWidgetTree* Tree = Blueprint->WidgetTree;
		UCanvasPanel* Canvas = Tree->ConstructWidget<UCanvasPanel>(UCanvasPanel::StaticClass(), TEXT("CanvasPanel_0"));
		Tree->RootWidget = Canvas;
		UButton* Button = Tree->ConstructWidget<UButton>(UButton::StaticClass(), TEXT("PlayButton"));
		UTextBlock* Label = Tree->ConstructWidget<UTextBlock>(UTextBlock::StaticClass(), TEXT("PlayText"));
		Label->SetText(FText::FromString(TEXT("Play")));
		Button->AddChild(Label);
		UCanvasPanelSlot* Placed = Canvas->AddChildToCanvas(Button);
		Placed->SetAnchors(FAnchors(0.5f, 0.5f));
		Placed->SetAlignment(FVector2D(0.5, 0.5));
		Placed->SetPosition(FVector2D(0, 120));
		Placed->SetSize(FVector2D(320, 90));
		UImage* Image = Tree->ConstructWidget<UImage>(UImage::StaticClass(), TEXT("Logo"));
		UCanvasPanelSlot* LogoSlot = Canvas->AddChildToCanvas(Image);
		LogoSlot->SetPosition(FVector2D(40, 40));
		LogoSlot->SetSize(FVector2D(256, 256));
		FString Text;
		FWidgetBlueprintEditorUtils::ExportWidgetsToText({ Canvas, Button, Label, Image }, Text);
		return Text;
	}

	void CheckBlueprint(const TSharedPtr<FJsonObject>& Case, const FObject& Result, UBlueprint*& Shared)
	{
		const FString Target = Field(Case, TEXT("target"));
		const FString Designer = Field(Case, TEXT("designer"));
		const bool bWidget = Target == TEXT("widget");
		bool bCompile = false;
		Case->TryGetBoolField(TEXT("compile"), bCompile);
		// A new Blueprint each time is slow, so cases that need nothing of their own share one.
		const bool bShare = !bCompile && !bWidget && Target == TEXT("actor");
		UBlueprint* Blueprint = bShare ? Shared : nullptr;
		if (!Blueprint) Blueprint = MakeBlueprint(bWidget);
		if (bShare) Shared = Blueprint;

		if (bWidget && !Designer.IsEmpty())
		{
			PasteWidgets(CastChecked<UWidgetBlueprint>(Blueprint), Designer);
			FKismetEditorUtilities::CompileBlueprint(Blueprint, EBlueprintCompileOptions::SkipGarbageCollection);
		}

		const FValues* Variables;
		if (Case->TryGetArrayField(TEXT("variables"), Variables))
		{
			for (const TSharedPtr<FJsonValue>& Item : *Variables)
			{
				const TSharedPtr<FJsonObject> Variable = Item->AsObject();
				FEdGraphPinType Type;
				Type.PinCategory = *Field(Variable, TEXT("category"));
				Type.PinSubCategory = *Field(Variable, TEXT("sub"));
				const FString Object = Field(Variable, TEXT("object"));
				if (!Object.IsEmpty()) Type.PinSubCategoryObject = LoadObject<UObject>(nullptr, *Object);
				FBlueprintEditorUtils::AddMemberVariable(Blueprint, *Field(Variable, TEXT("name")), Type);
			}
		}

		UEdGraph* Graph = nullptr;
		if (Target == TEXT("function"))
		{
			Graph = FBlueprintEditorUtils::CreateNewGraph(Blueprint, TEXT("PasteTarget"), UEdGraph::StaticClass(), UEdGraphSchema_K2::StaticClass());
			FBlueprintEditorUtils::AddFunctionGraph<UClass>(Blueprint, Graph, true, nullptr);
		}
		else
		{
			Graph = FBlueprintEditorUtils::FindEventGraph(Blueprint);
			if (!Graph)
			{
				Graph = FBlueprintEditorUtils::CreateNewGraph(Blueprint, TEXT("EventGraph"), UEdGraph::StaticClass(), UEdGraphSchema_K2::StaticClass());
				FBlueprintEditorUtils::AddUbergraphPage(Blueprint, Graph);
			}
		}
		// Anything already there, such as the ghost events of a new Blueprint, would stop the same event being pasted.
		for (int32 Index = Graph->Nodes.Num() - 1; Index >= 0; --Index)
		{
			if (Graph->Nodes[Index]->CanUserDeleteNode()) Graph->RemoveNode(Graph->Nodes[Index]);
		}

		TSet<UEdGraphNode*> Pasted;
		Paste(Graph, Field(Case, TEXT("text")), Result, Pasted);
		if (bCompile) Compile(Blueprint, Result);
		FValues Nodes;
		for (const UEdGraphNode* Node : Pasted) Nodes.Add(Value(Describe(Node)));
		Result->SetArrayField(TEXT("nodes"), Nodes);
		if (bWidget) Result->SetArrayField(TEXT("widgets"), DescribeWidgets(CastChecked<UWidgetBlueprint>(Blueprint)));
		if (bShare)
		{
			for (UEdGraphNode* Node : Pasted) Graph->RemoveNode(Node);
		}
	}

	void CheckMaterial(const TSharedPtr<FJsonObject>& Case, const FObject& Result)
	{
		UMaterial* Material = NewObject<UMaterial>(GetTransientPackage());
		UMaterialGraph* Graph = CastChecked<UMaterialGraph>(FBlueprintEditorUtils::CreateNewGraph(
			Material, NAME_None, UMaterialGraph::StaticClass(), UMaterialGraphSchema::StaticClass()));
		Graph->Material = Material;
		Material->MaterialGraph = Graph;
		Graph->RebuildGraph();

		TSet<UEdGraphNode*> Pasted;
		Paste(Graph, Field(Case, TEXT("text")), Result, Pasted);
		// The rest of FMaterialEditor::PasteNodesHere.
		TArray<UMaterialExpression*> Expressions;
		for (UEdGraphNode* Node : Pasted)
		{
			if (UMaterialGraphNode* Graphed = Cast<UMaterialGraphNode>(Node))
			{
				UMaterialExpression* Expression = Graphed->MaterialExpression;
				if (!Expression) continue;
				Expression->Material = Material;
				if (Expression->HasAParameterName()) Expression->ValidateParameterName();
				Expressions.Add(Expression);
				Material->GetExpressionCollection().AddExpression(Expression);
			}
			else if (UMaterialGraphNode_Comment* Comment = Cast<UMaterialGraphNode_Comment>(Node))
			{
				if (Comment->MaterialExpressionComment) Material->GetExpressionCollection().AddComment(Comment->MaterialExpressionComment);
			}
		}
		for (UMaterialExpression* Expression : Expressions) Expression->PostCopyNode(Expressions);
		Graph->LinkMaterialExpressionsFromGraph();

		FValues Nodes;
		for (const UEdGraphNode* Node : Pasted)
		{
			FObject Entry = Describe(Node);
			const UMaterialGraphNode* Graphed = Cast<UMaterialGraphNode>(Node);
			if (Graphed && Graphed->MaterialExpression)
			{
				Entry->SetStringField(TEXT("expression"), Graphed->MaterialExpression->GetClass()->GetName());
				FObject Properties = MakeShared<FJsonObject>();
				for (const TCHAR* Name : { TEXT("R"), TEXT("Constant"), TEXT("DefaultValue"), TEXT("ParameterName") })
				{
					if (const FProperty* Property = Graphed->MaterialExpression->GetClass()->FindPropertyByName(Name))
					{
						FString Text;
						Property->ExportTextItem_InContainer(Text, Graphed->MaterialExpression, nullptr, nullptr, PPF_None);
						Properties->SetStringField(Name, Text);
					}
				}
				Entry->SetObjectField(TEXT("properties"), Properties);
			}
			Nodes.Add(Value(Entry));
		}
		Result->SetArrayField(TEXT("nodes"), Nodes);
	}
}

UPasteCheckCommandlet::UPasteCheckCommandlet()
{
	IsClient = false;
	IsServer = false;
	IsEditor = true;
	LogToConsole = false;
}

int32 UPasteCheckCommandlet::Main(const FString& Params)
{
	FString In, Out, Sample;
	if (!FParse::Value(*Params, TEXT("Out="), Out)) return 1;
	// -Sample writes a Designer copy of Unreal's own instead of checking cases.
	if (FParse::Param(*Params, TEXT("Sample")))
	{
		return FFileHelper::SaveStringToFile(SampleCopy(), *Out, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM) ? 0 : 1;
	}
	FString Json;
	if (!FParse::Value(*Params, TEXT("In="), In) || !FFileHelper::LoadFileToString(Json, *In)) return 1;
	TArray<TSharedPtr<FJsonValue>> Cases;
	if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json), Cases)) return 1;

	FValues Results;
	UBlueprint* Shared = nullptr;
	int32 Done = 0;
	for (const TSharedPtr<FJsonValue>& Item : Cases)
	{
		const TSharedPtr<FJsonObject> Case = Item->AsObject();
		FObject Result = MakeShared<FJsonObject>();
		Result->SetStringField(TEXT("id"), Field(Case, TEXT("id")));
		if (Field(Case, TEXT("target")) == TEXT("material")) CheckMaterial(Case, Result);
		else CheckBlueprint(Case, Result, Shared);
		Results.Add(Value(Result));
		if (++Done % 200 == 0)
		{
			Shared = nullptr;
			CollectGarbage(GARBAGE_COLLECTION_KEEPFLAGS);
		}
	}

	FString Text;
	FJsonSerializer::Serialize(Results, TJsonWriterFactory<>::Create(&Text));
	return FFileHelper::SaveStringToFile(Text, *Out, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM) ? 0 : 1;
}
