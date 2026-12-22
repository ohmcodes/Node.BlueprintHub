#pragma once

#include "Commandlets/Commandlet.h"
#include "PasteCheckCommandlet.generated.h"

/** Pastes clipboard text into scratch assets and writes what Unreal made of it: -run=PasteCheck -In=<cases.json> -Out=<file.json> */
UCLASS()
class UPasteCheckCommandlet : public UCommandlet
{
	GENERATED_BODY()

public:
	UPasteCheckCommandlet();
	virtual int32 Main(const FString& Params) override;
};
